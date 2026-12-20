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
  Publisher,
  MediaSession,
  Subscriber,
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
    for (const receiver of this.sessions.receivers(participantId))
      this.retireSession(receiver, now);
    const session = this.sessions.find(participantId);
    return session ? this.retirePublisher(session, now) : [];
  }

  private retireSession(session: MediaSession, now: number): void {
    if (!this.sessions.remove(session)) return;
    this.cleanup.queueVoice(
      {
        sessionId: session.sessionId,
        mids: session.mid ? [session.mid] : [],
        pendingTrackId:
          session.status === "ALLOCATING"
            ? (session.publicationId ?? session.id)
            : undefined,
      },
      now,
    );
  }

  private retirePublisher(session: Publisher, now: number): ServerMessage[] {
    for (const receiver of this.sessions.listeners(session.id))
      this.retireSession(receiver, now);
    this.retireSession(session, now);
    return [
      {
        type: "voice.publisher.unavailable",
        payload: {
          ...this.sessions.project(session),
          publicationId: null,
          micStatus: "UNAVAILABLE",
          status: "CONNECTING",
          updatedAt: now,
        },
      },
    ];
  }

  /**
   * Serialize each stream across provider awaits. Different listeners can
   * still gather answers and connect concurrently.
   */
  async handle(
    command: VoiceCommand,
    context: CommandContext,
  ): Promise<VoiceOutcome> {
    const scope =
      command.type === "voice.turn.credentials"
        ? "turn"
        : "subscriptionId" in command.payload ||
            command.type === "voice.subscriber.session.create"
          ? command.payload.publicationId
          : "publisher";
    const key = context.participantId + ":" + scope;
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
    const { participantId, broadcast } = context;
    const { requestId } = command;
    switch (command.type) {
      case "voice.turn.credentials":
        return this.credentials(requestId, context);
      case "voice.subscriber.session.create":
        return this.createReceiver(command, context);
      case "voice.subscriber.offer.request":
      case "voice.subscriber.answer":
      case "voice.subscriber.connected":
      case "voice.subscriber.session.close": {
        const { publicationId, subscriptionId } = command.payload;
        const receiver = this.sessions.receiver(participantId, publicationId);
        if (command.type === "voice.subscriber.session.close") {
          if (receiver?.id === subscriptionId)
            this.rooms.transact(() =>
              this.retireSession(receiver, this.clock()),
            );
          return [
            { type: "voice.subscriber.session.closed", requestId, payload: {} },
            null,
          ];
        }
        if (receiver?.id !== subscriptionId) return [null, "FORBIDDEN"];
        if (command.type === "voice.subscriber.offer.request")
          return this.offer(requestId, receiver, context);
        if (command.type === "voice.subscriber.answer")
          return this.answer(command, receiver, context);
        if (!this.confirm(receiver)) return [null, "FORBIDDEN"];
        return [
          { type: "voice.subscriber.connected.ack", requestId, payload: {} },
          null,
        ];
      }
      case "voice.publisher.session.create":
        return this.createPublisher(requestId, context);
    }
    const session = this.sessions.find(participantId);
    if (command.type === "voice.publisher.session.close") {
      if (session?.id === command.payload.publicationId) {
        const events = this.rooms.transact(() =>
          this.retirePublisher(session, this.clock()),
        );
        for (const event of events) broadcast(event);
      }
      return [
        { type: "voice.publisher.session.closed", requestId, payload: {} },
        null,
      ];
    }
    if (!session) return [null, "missing-session"];
    if (session.id !== command.payload.publicationId)
      return [null, "FORBIDDEN"];
    if (command.type === "voice.publisher.offer")
      return this.publish(command, session, context);
    if (command.type === "voice.publisher.connected") {
      const connected = this.confirm(session);
      if (!connected) return [null, "FORBIDDEN"];
      if (session.status !== "CONNECTED")
        broadcast({
          type: "voice.publisher.available",
          payload: this.sessions.project(connected),
        });
      return [
        { type: "voice.publisher.connected.ack", requestId, payload: {} },
        null,
      ];
    }
    if (session.status !== "CONNECTING" && session.status !== "CONNECTED")
      return [null, "FORBIDDEN"];
    const updated = {
      ...session,
      micStatus: command.payload.micStatus,
      updatedAt: this.clock(),
    };
    this.sessions.save(updated);
    const payload = this.sessions.project(updated);
    broadcast({ type: "voice.publisher.updated", payload });
    return [{ type: "voice.publisher.mute.updated", requestId, payload }, null];
  }

  /**
   * A lost acknowledgement may be retried. Return the exact committed
   * session so the live broadcast and snapshot use the same timestamp.
   */
  private confirm<T extends MediaSession>(session: T): T | null {
    if (session.status === "CONNECTED") return session;
    if (session.status !== "CONNECTING") return null;
    const connected = {
      ...session,
      status: "CONNECTED" as const,
      updatedAt: this.clock(),
    };
    this.sessions.save(connected);
    return connected;
  }

  private async createPublisher(
    requestId: string,
    { authorized, participantId, broadcast }: CommandContext,
  ): Promise<VoiceOutcome> {
    const { sessionId } = await this.providers.sfu().createSession();
    if (!authorized()) return [null, "FORBIDDEN"];
    const now = this.clock();
    const session: Publisher = {
      id: this.randomId(),
      type: "PUBLISHER",
      participantId,
      sessionId,
      publicationId: null,
      mid: null,
      micStatus: "UNAVAILABLE",
      status: "SESSION_CREATED",
      updatedAt: now,
    };
    const events = this.rooms.transact(() => {
      const previous = this.sessions.find(participantId);
      const retired = previous ? this.retirePublisher(previous, now) : [];
      this.sessions.save(session);
      return retired;
    });
    for (const event of events) broadcast(event);
    broadcast({
      type: "voice.publisher.updated",
      payload: this.sessions.project(session),
    });
    return [
      {
        type: "voice.publisher.session.created",
        requestId,
        payload: { publicationId: session.id },
      },
      null,
    ];
  }

  private async publish(
    command: Command<"voice.publisher.offer">,
    session: Publisher,
    { authorized }: CommandContext,
  ): Promise<VoiceOutcome> {
    const { mid, description, publicationId } = command.payload;
    if (session.status !== "SESSION_CREATED") return [null, "FORBIDDEN"];
    if (!isMicrophoneOffer(description.sdp, mid))
      return [null, "INVALID_INPUT"];
    this.sessions.save({
      ...session,
      mid,
      status: "ALLOCATING",
      updatedAt: this.clock(),
    });
    const answer = await this.providers
      .sfu()
      .publishTracks(session.sessionId, description, [
        { mid, trackName: publicationId },
      ]);
    if (
      !authorized() ||
      this.sessions.find(session.participantId)?.id !== session.id
    ) {
      this.finishRetired(session, publicationId, mid);
      return [null, "FORBIDDEN"];
    }
    this.sessions.save({
      ...session,
      mid,
      status: "CONNECTING",
      updatedAt: this.clock(),
    });
    return [
      {
        type: "voice.publisher.answer",
        requestId: command.requestId,
        payload: { description: answer },
      },
      null,
    ];
  }

  private async createReceiver(
    command: Command<"voice.subscriber.session.create">,
    context: CommandContext,
  ): Promise<VoiceOutcome> {
    const { publicationId, participantId: publisherId } = command.payload;
    const { participantId } = context;
    const target = this.sessions.find(publisherId);
    if (
      target?.id !== publicationId ||
      target.status !== "CONNECTED" ||
      participantId === publisherId
    )
      return [null, "FORBIDDEN"];
    const { sessionId } = await this.providers.sfu().createSession();
    if (
      !context.authorized() ||
      this.sessions.find(publisherId)?.id !== publicationId
    )
      return [null, "FORBIDDEN"];
    const receiver: Subscriber = {
      id: this.randomId(),
      type: "SUBSCRIBER",
      participantId,
      sessionId,
      publicationId,
      mid: null,
      micStatus: null,
      status: "SESSION_CREATED",
      updatedAt: this.clock(),
    };
    this.rooms.transact(() => {
      const previous = this.sessions.receiver(participantId, publicationId);
      if (previous) this.retireSession(previous, this.clock());
      this.sessions.save(receiver);
    });
    return [
      {
        type: "voice.subscriber.session.created",
        requestId: command.requestId,
        payload: { subscriptionId: receiver.id },
      },
      null,
    ];
  }

  private async offer(
    requestId: string,
    receiver: Subscriber,
    context: CommandContext,
  ): Promise<VoiceOutcome> {
    if (receiver.status === "ALLOCATING") return [null, "pending-track"];
    if (receiver.status !== "SESSION_CREATED") return [null, "FORBIDDEN"];
    const { sessionId, publicationId } = receiver;
    const target = this.sessions.publisherById(publicationId);
    if (target?.status !== "CONNECTED") return [null, "FORBIDDEN"];
    this.sessions.save({
      ...receiver,
      status: "ALLOCATING",
      updatedAt: this.clock(),
    });
    let result: Awaited<ReturnType<RealtimeSfuService["subscribeTracks"]>>;
    try {
      result = await this.providers
        .sfu()
        .subscribeTracks(sessionId, [
          { sessionId: target.sessionId, trackName: publicationId },
        ]);
    } catch (error: unknown) {
      if (
        !(error instanceof SfuRequestError) ||
        error.reason !== "subscription-rejected"
      )
        throw error;
      this.rooms.transact(() => {
        if (!this.sessions.remove(receiver))
          this.settleRetired(sessionId, publicationId);
      });
      return [null, context.authorized() ? "NOT_FOUND" : "FORBIDDEN"];
    }
    const mid = result.tracks[0].mid;
    if (!context.authorized() || !this.current(receiver)) {
      this.finishRetired(receiver, publicationId, mid);
      return [null, "FORBIDDEN"];
    }
    this.sessions.save({
      ...receiver,
      mid,
      status: "AWAITING_ANSWER",
      updatedAt: this.clock(),
    });
    return [
      {
        type: "voice.subscriber.offer",
        requestId,
        payload: { mid, description: result.sessionDescription },
      },
      null,
    ];
  }

  private current(receiver: Subscriber): boolean {
    return (
      this.sessions.receiver(receiver.participantId, receiver.publicationId)
        ?.id === receiver.id
    );
  }

  private async answer(
    command: Command<"voice.subscriber.answer">,
    receiver: Subscriber,
    context: CommandContext,
  ): Promise<VoiceOutcome> {
    if (receiver.status !== "AWAITING_ANSWER") return [null, "FORBIDDEN"];
    // Consume the offer before awaiting the provider to fence replay after eviction.
    this.sessions.save({
      ...receiver,
      status: "ANSWERING",
      updatedAt: this.clock(),
    });
    await this.providers
      .sfu()
      .renegotiate(receiver.sessionId, command.payload.description);
    if (!context.authorized() || !this.current(receiver))
      return [null, "FORBIDDEN"];
    this.sessions.save({
      ...receiver,
      status: "CONNECTING",
      updatedAt: this.clock(),
    });
    return [
      {
        type: "voice.subscriber.answer.accepted",
        requestId: command.requestId,
        payload: {},
      },
      null,
    ];
  }

  private finishRetired(
    session: MediaSession,
    publicationId: string,
    mid: string,
  ): void {
    this.rooms.transact(() => {
      if (this.sessions.remove(session))
        this.cleanup.queueVoice(
          { sessionId: session.sessionId, mids: [mid] },
          this.clock(),
        );
      else this.settleRetired(session.sessionId, publicationId, mid);
    });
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
}
