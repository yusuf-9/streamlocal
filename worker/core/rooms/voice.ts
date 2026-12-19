import type { ErrorCode, Result } from "../../../src/shared/contracts/http";
import type {
  ServerMessage,
  VoiceCommand,
  VoiceReply,
} from "../../../src/shared/contracts/realtime";
import {
  SfuRequestError,
  type RealtimeSfuService,
} from "../../services/realtime-sfu";
import type { TurnCredentialService } from "../../services/turn";
import type { CleanupRepository } from "./cleanup-repository";
import type { RoomRepository } from "./repository";
import type {
  VoiceRepository,
  StoredVoiceSession,
  StoredReceiver,
} from "./voice-repository";

export interface VoiceProviders {
  sfu(): RealtimeSfuService;
  turn(): TurnCredentialService;
}

export type VoiceGuard = "busy" | "missing-session" | "pending-track";
type VoiceOutcome = Result<
  VoiceReply,
  Exclude<ErrorCode, "UNAVAILABLE"> | VoiceGuard
>;
type ConnectedSession = StoredVoiceSession & { sessionId: string };
type Command<T extends VoiceCommand["type"]> = Extract<
  VoiceCommand,
  { type: T }
>;

interface CommandContext {
  participantId: string;
  authorized: () => boolean;
  broadcast: (event: ServerMessage) => void;
}

/**
 * Validates the publication offer's media intent before forwarding it. A room
 * microphone publishes exactly one sending audio section.
 */
function isMicrophoneOffer(sdp: string, mid: string): boolean {
  const lines = sdp.split(/\r?\n/u);
  const media: string[][] = [];
  for (const line of lines) {
    if (line.startsWith("m=")) media.push([]);
    if (media.length > 0) media[media.length - 1].push(line);
  }
  if (media.length !== 1) return false;
  const [section] = media;
  const [kind, port] = section[0].split(/\s+/u);
  return (
    kind === "m=audio" &&
    port !== "0" &&
    section.includes(`a=mid:${mid}`) &&
    !section.includes("a=recvonly") &&
    !section.includes("a=inactive")
  );
}

/**
 * Routes each authenticated stream to its own provider session.
 * Each request rechecks the socket after a provider await. Subscription and
 * retirement ownership are resolved through the room's SQLite projections.
 */
export class RoomVoice {
  private readonly busy = new Set<string>();

  constructor(
    private readonly rooms: RoomRepository,
    private readonly sessions: VoiceRepository,
    private readonly cleanup: Pick<
      CleanupRepository,
      "queueVoice" | "retiredAllocation" | "saveVoice" | "complete"
    >,
    private readonly providers: VoiceProviders,
    private readonly turnTtl: number,
    private readonly clock: () => number,
    private readonly randomId: () => string,
  ) {}

  /**
   * Prevents cleanup racing an unresolved track allocation.
   */
  hasPendingOperations(): boolean {
    return this.busy.size > 0;
  }

  /**
   * Withdraws a departed or superseded voice session and journals closure of
   * its known tracks. The membership or replacement transaction owns commit.
   */
  retire(participantId: string, now: number): ServerMessage[] {
    const session = this.sessions.find(participantId);
    if (!session) return [];
    for (const receiver of this.sessions.receivers(participantId))
      this.retireReceiver(receiver, now);
    this.sessions.remove(participantId);
    return this.retirePublisher(session, now);
  }

  private retireReceiver(receiver: StoredReceiver, now: number): void {
    if (!this.sessions.dropReceiver(receiver)) return;
    this.cleanup.queueVoice(
      {
        sessionId: receiver.sessionId,
        mids: receiver.mid ? [receiver.mid] : [],
        pendingTrackId: receiver.mid ? undefined : receiver.publicationId,
      },
      now,
    );
  }

  private retirePublisher(
    session: StoredVoiceSession,
    now: number,
  ): ServerMessage[] {
    if (session.sessionId)
      this.cleanup.queueVoice(
        {
          sessionId: session.sessionId,
          mids: session.mid ? [session.mid] : [],
          pendingTrackId: session.pendingTrackId ?? undefined,
        },
        now,
      );
    if (!session.publicationId) return [];
    return [
      {
        type: "voice.track.removed",
        payload: this.sessions.project({
          ...session,
          publicationId: null,
          micStatus: "UNAVAILABLE",
          updatedAt: now,
        }),
      },
    ];
  }

  /**
   * Admits one mutation per stream across hibernation callbacks. An outstanding
   * SFU offer is recorded without retaining its SDP, fencing later mutations
   * until the client answers or replaces the connection.
   */
  async handle(
    command: VoiceCommand,
    context: CommandContext,
  ): Promise<VoiceOutcome> {
    const { participantId } = context;
    const scope =
      command.type === "voice.subscribe" || command.type === "voice.renegotiate"
        ? command.payload.publicationId
        : command.type === "voice.turn.credentials"
          ? "turn"
          : "publisher";
    const key = participantId + ":" + scope;
    if (this.busy.has(key)) return [null, "busy"];
    this.busy.add(key);
    try {
      return await this.dispatch(command, context);
    } finally {
      this.busy.delete(key);
    }
  }

  private async dispatch(
    command: VoiceCommand,
    context: CommandContext,
  ): Promise<VoiceOutcome> {
    const { requestId } = command;
    if (command.type === "voice.turn.credentials")
      return this.credentials(requestId, context);
    if (command.type === "voice.subscribe")
      return this.subscribe(command, context);
    if (command.type === "voice.renegotiate")
      return this.renegotiate(command, context);
    const session = this.sessions.find(context.participantId);
    if (command.type === "voice.connect")
      return this.connect(requestId, context, session);
    if (
      command.type === "voice.status" &&
      (!session || command.payload.status === "FAILED")
    ) {
      const payload = this.replaceSession(
        context,
        null,
        command.payload.status,
      );
      return [{ type: "voice.status.updated", requestId, payload }, null];
    }
    if (!session) return [null, "missing-session"];
    if (command.type === "voice.status" || command.type === "voice.mute")
      return this.assign(command, session, context);
    if (!session.sessionId) return [null, "missing-session"];
    // Negotiation must wait until the session is replaced or the allocation
    // is definitively resolved. Status and mute do not touch SDP.
    if (session.pendingTrackId) return [null, "pending-track"];
    const connected = { ...session, sessionId: session.sessionId };
    return this.publish(command, connected, context);
  }

  private async credentials(
    requestId: string,
    { authorized }: CommandContext,
  ): Promise<VoiceOutcome> {
    const iceServers = await this.providers
      .turn()
      .createCredentials(this.turnTtl);
    return authorized()
      ? [
          {
            type: "voice.turn.credentials.issued",
            requestId,
            payload: { iceServers },
          },
          null,
        ]
      : [null, "FORBIDDEN"];
  }

  private async connect(
    requestId: string,
    context: CommandContext,
    session: StoredVoiceSession | null,
  ): Promise<VoiceOutcome> {
    const { sessionId } = await this.providers.sfu().createSession();
    if (!context.authorized()) return [null, "FORBIDDEN"];
    const payload = this.replaceSession(
      context,
      sessionId,
      session?.sessionId ? "RECONNECTING" : "CONNECTING",
    );
    return [{ type: "voice.connected", requestId, payload }, null];
  }

  /**
   * Replacement and failed-session assignment both retire existing tracks
   * in the transaction that resets negotiation. Publish only after commit.
   */
  private replaceSession(
    { participantId, broadcast }: CommandContext,
    sessionId: string | null,
    status: StoredVoiceSession["status"],
  ) {
    const now = this.clock();
    const replacement: StoredVoiceSession = {
      participantId,
      sessionId,
      publicationId: null,
      mid: null,
      pendingTrackId: null,
      status,
      micStatus: "UNAVAILABLE",
      updatedAt: now,
    };
    const events = this.rooms.transact(() => {
      const previous = this.sessions.find(participantId);
      const events = previous ? this.retirePublisher(previous, now) : [];
      this.sessions.save(replacement);
      return events;
    });
    const payload = this.sessions.project(replacement);
    for (const event of events) broadcast(event);
    broadcast({ type: "voice.participant.updated", payload });
    return payload;
  }

  private async publish(
    command: Command<"voice.publish">,
    session: ConnectedSession,
    { authorized, broadcast }: CommandContext,
  ): Promise<VoiceOutcome> {
    const { requestId } = command;
    const { mid, description } = command.payload;
    if (session.mid) return [null, "FORBIDDEN"];
    if (!isMicrophoneOffer(description.sdp, mid))
      return [null, "INVALID_INPUT"];
    const publicationId = this.randomId();
    // Journal the publication before any SFU allocation can occur.
    this.sessions.save({ ...session, mid, pendingTrackId: publicationId });
    const answer = await this.providers
      .sfu()
      .publishTracks(session.sessionId, description, [
        { mid, trackName: publicationId },
      ]);
    if (!authorized()) {
      this.rooms.transact(() => {
        if (
          this.sessions.find(session.participantId)?.sessionId ===
          session.sessionId
        ) {
          this.sessions.save({ ...session, sessionId: null });
          this.cleanup.queueVoice(
            { sessionId: session.sessionId, mids: [mid] },
            this.clock(),
          );
        } else this.settleRetired(session.sessionId, publicationId, mid);
      });
      return [null, "FORBIDDEN"];
    }
    const updated = {
      ...session,
      mid,
      publicationId,
      updatedAt: this.clock(),
    };
    this.sessions.save(updated);
    const projected = this.sessions.project(updated);
    broadcast({ type: "voice.track.published", payload: projected });
    return [
      {
        type: "voice.published",
        requestId,
        payload: { description: answer, session: projected },
      },
      null,
    ];
  }

  private async renegotiate(
    command: Command<"voice.renegotiate">,
    context: CommandContext,
  ): Promise<VoiceOutcome> {
    const { publicationId, subscriptionId, description } = command.payload;
    const receiver = this.sessions.receiver(
      context.participantId,
      publicationId,
    );
    if (
      !receiver ||
      receiver.subscriptionId !== subscriptionId ||
      !receiver.awaitingAnswer ||
      !receiver.mid
    )
      return [null, "FORBIDDEN"];
    // Consume the answer before calling the SFU. A lost response must not
    // allow the same answer to be applied again after room eviction.
    this.sessions.saveReceiver({ ...receiver, awaitingAnswer: 0 });
    await this.providers.sfu().renegotiate(receiver.sessionId, description);
    if (!context.authorized() || !this.current(receiver))
      return [null, "FORBIDDEN"];
    return [
      { type: "voice.renegotiated", requestId: command.requestId, payload: {} },
      null,
    ];
  }

  private assign(
    command: Command<"voice.status" | "voice.mute">,
    session: StoredVoiceSession,
    { broadcast }: CommandContext,
  ): VoiceOutcome {
    const { requestId } = command;
    if (
      command.type === "voice.mute" &&
      !session.publicationId &&
      command.payload.micStatus !== "UNAVAILABLE"
    )
      return [null, "FORBIDDEN"];
    const updated = { ...session, ...command.payload, updatedAt: this.clock() };
    this.sessions.save(updated);
    const payload = this.sessions.project(updated);
    broadcast({ type: "voice.participant.updated", payload });
    return [
      {
        type:
          command.type === "voice.mute"
            ? "voice.mute.updated"
            : "voice.status.updated",
        requestId,
        payload,
      },
      null,
    ];
  }

  private current(receiver: StoredReceiver): boolean {
    return (
      this.sessions.receiver(receiver.participantId, receiver.publicationId)
        ?.sessionId === receiver.sessionId
    );
  }

  /**
   * Complete a journal entry if a provider result arrives after room exit
   * or replacement. An uncertain outcome still needs provider inspection.
   */
  private settleRetired(
    sessionId: string,
    trackId: string,
    mid?: string,
  ): void {
    const retired = this.cleanup.retiredAllocation(sessionId, trackId);
    if (!retired) return;
    const known = new Set(retired.voice.mids);
    if (mid) known.add(mid);
    if (!known.size) this.cleanup.complete(retired.id);
    else this.cleanup.saveVoice(retired.id, { sessionId, mids: [...known] });
  }

  /**
   * Reserve exactly one private receiver per publisher. A fresh attempt
   * retires the old transport without touching the microphone or other feeds.
   */
  private async subscribe(
    command: Command<"voice.subscribe">,
    context: CommandContext,
  ): Promise<VoiceOutcome> {
    const { requestId, payload } = command;
    const {
      publicationId,
      subscriptionId,
      participantId: publisherId,
    } = payload;
    const { participantId } = context;
    const existing = this.sessions.receiver(participantId, publicationId);
    if (payload.remove) {
      if (
        existing?.subscriptionId === subscriptionId &&
        existing.publisherId === publisherId
      )
        this.rooms.transact(() => this.retireReceiver(existing, this.clock()));
      return [{ type: "voice.subscribed", requestId, payload: null }, null];
    }
    const target = this.sessions.find(publisherId);
    if (
      !target?.sessionId ||
      target.publicationId !== publicationId ||
      publisherId === participantId
    )
      return [null, "FORBIDDEN"];
    if (existing?.subscriptionId === subscriptionId)
      return [null, existing.mid ? "FORBIDDEN" : "pending-track"];
    const provider = this.providers.sfu();
    const { sessionId } = await provider.createSession();
    if (
      !context.authorized() ||
      this.sessions.find(publisherId)?.publicationId !== publicationId
    )
      return [null, "FORBIDDEN"];
    const receiver: StoredReceiver = {
      participantId,
      publisherId,
      publicationId,
      subscriptionId,
      sessionId,
      mid: null,
      awaitingAnswer: 0,
    };
    this.rooms.transact(() => {
      if (!this.sessions.find(participantId))
        this.sessions.save({
          participantId,
          sessionId: null,
          publicationId: null,
          mid: null,
          pendingTrackId: null,
          status: "CONNECTING",
          micStatus: "UNAVAILABLE",
          updatedAt: this.clock(),
        });
      const previous = this.sessions.forPublisher(participantId, publisherId);
      if (previous) this.retireReceiver(previous, this.clock());
      this.sessions.saveReceiver(receiver);
    });
    let result: Awaited<ReturnType<RealtimeSfuService["subscribeTracks"]>>;
    try {
      result = await provider.subscribeTracks(sessionId, [
        { sessionId: target.sessionId, trackName: publicationId },
      ]);
    } catch (error: unknown) {
      if (
        !(error instanceof SfuRequestError) ||
        error.reason !== "subscription-rejected"
      )
        throw error;
      this.rooms.transact(() => {
        if (!this.sessions.dropReceiver(receiver))
          this.settleRetired(sessionId, publicationId);
      });
      return [null, context.authorized() ? "NOT_FOUND" : "FORBIDDEN"];
    }
    const mid = result.tracks[0].mid;
    if (!context.authorized() || !this.current(receiver)) {
      this.rooms.transact(() => {
        if (this.sessions.dropReceiver(receiver))
          this.cleanup.queueVoice({ sessionId, mids: [mid] }, this.clock());
        else this.settleRetired(sessionId, publicationId, mid);
      });
      return [null, "FORBIDDEN"];
    }
    this.sessions.saveReceiver({ ...receiver, mid, awaitingAnswer: 1 });
    return [
      {
        type: "voice.subscribed",
        requestId,
        payload: { mid, description: result.sessionDescription },
      },
      null,
    ];
  }
}
