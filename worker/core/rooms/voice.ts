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
import type { VoiceRepository, StoredVoiceSession } from "./voice-repository";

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
 * microphone may send one audio mid. Existing receivers may remain in SDP.
 */
function isMicrophoneOffer(sdp: string, mid: string): boolean {
  const lines = sdp.split(/\r?\n/u);
  const media: string[][] = [];
  for (const line of lines) {
    if (line.startsWith("m=")) media.push([]);
    if (media.length > 0) media[media.length - 1].push(line);
  }
  let publishing = 0;
  for (const section of media) {
    const [kind, port] = section[0].split(/\s+/u);
    if (kind !== "m=audio") return false;
    if (port === "0") continue;
    const direction = section.find((line) =>
      /^a=(sendrecv|sendonly|recvonly|inactive)$/u.test(line),
    );
    if (direction === "a=recvonly" || direction === "a=inactive") continue;
    if (!section.includes(`a=mid:${mid}`)) return false;
    publishing += 1;
  }
  return publishing === 1;
}

/**
 * Maps authenticated voice commands to one provider session per participant.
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
    const mids = this.sessions.remove(session);
    if (session.sessionId)
      this.cleanup.queueVoice(
        {
          sessionId: session.sessionId,
          mids,
          // An abandoned negotiation with a known mid already queued its
          // closure. Only uncertain allocation still requires inspection.
          pendingTrackId: session.awaitingAnswer
            ? undefined
            : (session.pendingTrackId ?? undefined),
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
   * Admits one mutation at a time across hibernation callbacks. An outstanding
   * SFU offer is recorded without retaining its SDP, fencing later mutations
   * until the client answers or replaces the connection.
   */
  async handle(
    command: VoiceCommand,
    context: CommandContext,
  ): Promise<VoiceOutcome> {
    const { participantId } = context;
    if (this.busy.has(participantId)) return [null, "busy"];
    this.busy.add(participantId);
    try {
      return await this.dispatch(command, context);
    } finally {
      this.busy.delete(participantId);
    }
  }

  private async dispatch(
    command: VoiceCommand,
    context: CommandContext,
  ): Promise<VoiceOutcome> {
    const { requestId } = command;
    if (command.type === "voice.turn.credentials")
      return this.credentials(requestId, context);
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
    if (!session?.sessionId) return [null, "missing-session"];
    if (command.type === "voice.status" || command.type === "voice.mute")
      return this.assign(command, session, context);
    // Negotiation must wait until the session is replaced or the allocation
    // is definitively resolved. Status and mute do not touch SDP.
    if (session.pendingTrackId) return [null, "pending-track"];
    const connected = { ...session, sessionId: session.sessionId };
    switch (command.type) {
      case "voice.publish":
        return this.publish(command, connected, context);
      case "voice.subscribe":
        return this.subscribe(command, connected, context);
      case "voice.renegotiate":
        return this.renegotiate(command, connected, context);
    }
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
      session ? "RECONNECTING" : "CONNECTING",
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
      awaitingAnswer: 0,
      status,
      micStatus: "UNAVAILABLE",
      updatedAt: now,
    };
    const events = this.rooms.transact(() => {
      const events = this.retire(participantId, now);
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
    if (session.mid || session.awaitingAnswer) return [null, "FORBIDDEN"];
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
      this.resolveAllocation(session, publicationId, {
        kind: "publication",
        mid,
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
    session: ConnectedSession,
    { authorized }: CommandContext,
  ): Promise<VoiceOutcome> {
    const { requestId } = command;
    if (!session.awaitingAnswer) return [null, "FORBIDDEN"];
    await this.providers
      .sfu()
      .renegotiate(session.sessionId, command.payload.description);
    if (!authorized()) return [null, "FORBIDDEN"];
    this.sessions.save({
      ...session,
      awaitingAnswer: 0,
      updatedAt: this.clock(),
    });
    return [{ type: "voice.renegotiated", requestId, payload: {} }, null];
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

  /**
   * A definitive rejection or abandoned success settles the original journal
   * even when the requester is gone. Never recreate a retired session or
   * publish a stale allocation. Unknown outcomes still require inspection.
   */
  private resolveAllocation(
    session: ConnectedSession,
    trackId: string,
    result:
      | { kind: "rejected" }
      | { kind: "publication" | "subscription"; mid: string },
  ): void {
    const { sessionId, participantId } = session;
    const mids = result.kind === "rejected" ? [] : [result.mid];
    this.rooms.transact(() => {
      if (
        this.sessions.settleAllocation(
          participantId,
          sessionId,
          trackId,
          result.kind,
        )
      ) {
        if (mids.length)
          this.cleanup.queueVoice({ sessionId, mids }, this.clock());
        return;
      }
      const retired = this.cleanup.retiredAllocation(sessionId, trackId);
      if (!retired) return;
      const known = [...new Set([...retired.voice.mids, ...mids])];
      if (known.length === 0) this.cleanup.complete(retired.id);
      else this.cleanup.saveVoice(retired.id, { sessionId, mids: known });
    });
  }

  private async removeSubscription(
    session: ConnectedSession,
    context: CommandContext,
    command: Command<"voice.subscribe">,
    existing: string | null,
  ): Promise<VoiceOutcome> {
    const {
      payload: { publicationId },
      requestId,
    } = command;
    if (existing)
      await this.providers.sfu().closeTracks(session.sessionId, [existing]);
    if (!context.authorized()) return [null, "FORBIDDEN"];
    this.sessions.dropSubscription(context.participantId, publicationId);
    return [{ type: "voice.subscribed", requestId, payload: null }, null];
  }

  private async subscribe(
    command: Command<"voice.subscribe">,
    session: ConnectedSession,
    context: CommandContext,
  ): Promise<VoiceOutcome> {
    const { participantId, publicationId, remove } = command.payload;
    const existing = this.sessions.subscription(
      context.participantId,
      publicationId,
    );
    const { requestId } = command;
    if (session.awaitingAnswer) return [null, "FORBIDDEN"];
    if (remove)
      return this.removeSubscription(session, context, command, existing);
    const target = this.sessions.find(participantId);
    if (
      !target?.sessionId ||
      target.publicationId !== publicationId ||
      participantId === context.participantId
    )
      return [null, "FORBIDDEN"];
    if (existing) return [null, "INVALID_INPUT"];
    // A remote mid is allocated by the SFU. Persist the publication locator
    // first so retirement can discover a mid even if no response arrives.
    const provider = this.providers.sfu();
    this.sessions.save({ ...session, pendingTrackId: publicationId });
    let result: Awaited<ReturnType<RealtimeSfuService["subscribeTracks"]>>;
    try {
      result = await provider.subscribeTracks(session.sessionId, [
        { sessionId: target.sessionId, trackName: publicationId },
      ]);
    } catch (error: unknown) {
      if (
        !(error instanceof SfuRequestError) ||
        error.reason !== "subscription-rejected"
      )
        throw error;
      const current = context.authorized();
      this.resolveAllocation(session, publicationId, { kind: "rejected" });
      return [null, current ? "NOT_FOUND" : "FORBIDDEN"];
    }
    const mid = result.tracks[0].mid;
    if (!context.authorized()) {
      this.resolveAllocation(session, publicationId, {
        kind: "subscription",
        mid,
      });
      return [null, "FORBIDDEN"];
    }
    // Even when the publisher retired during the provider call, complete the
    // handshake before closing this receiver through the next reconciliation.
    this.sessions.addSubscription(context.participantId, publicationId, mid);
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
