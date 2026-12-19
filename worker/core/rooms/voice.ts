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
    private readonly cleanup: Pick<CleanupRepository, "queueVoice">,
    private readonly providers: VoiceProviders,
    private readonly turnTtl: number,
    private readonly clock: () => number,
    private readonly randomId: () => string,
  ) {}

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
   * Admits one mutation at a time across hibernation callbacks. An outstanding
   * SFU offer is recorded without retaining its SDP, fencing later mutations
   * until the client answers or replaces the connection.
   */
  async handle(
    command: VoiceCommand,
    context: CommandContext,
  ): Promise<Result<VoiceReply, ErrorCode>> {
    const { participantId } = context;
    if (this.busy.has(participantId)) return [null, "UNAVAILABLE"];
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
  ): Promise<Result<VoiceReply, ErrorCode>> {
    const { participantId, authorized, broadcast } = context;
    const { requestId } = command;
    const session = this.sessions.find(participantId);
    const now = this.clock();
    if (command.type === "voice.turn.credentials") {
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
    if (command.type === "voice.connect") {
      const { sessionId } = await this.providers.sfu().createSession();
      if (!authorized()) return [null, "FORBIDDEN"];
      const replacement: StoredVoiceSession = {
        participantId,
        sessionId,
        publicationId: null,
        mid: null,
        pendingTrackId: null,
        awaitingAnswer: 0,
        status: session ? "RECONNECTING" : "CONNECTING",
        micStatus: "UNAVAILABLE",
        updatedAt: this.clock(),
      };
      const events = this.rooms.transact(() => {
        const events = this.retire(participantId, this.clock());
        this.sessions.save(replacement);
        return events;
      });
      const payload = this.sessions.project(replacement);
      for (const event of events) broadcast(event);
      broadcast({ type: "voice.participant.updated", payload });
      return [{ type: "voice.connected", requestId, payload }, null];
    }
    if (
      command.type === "voice.status" &&
      (!session || command.payload.status === "FAILED")
    ) {
      const updated: StoredVoiceSession = {
        participantId,
        sessionId: null,
        publicationId: null,
        mid: null,
        pendingTrackId: null,
        awaitingAnswer: 0,
        status: command.payload.status,
        micStatus: "UNAVAILABLE",
        updatedAt: this.clock(),
      };
      const events = this.rooms.transact(() => {
        const events = this.retire(participantId, this.clock());
        this.sessions.save(updated);
        return events;
      });
      const payload = this.sessions.project(updated);
      for (const event of events) broadcast(event);
      broadcast({ type: "voice.participant.updated", payload });
      return [{ type: "voice.status.updated", requestId, payload }, null];
    }
    if (!session?.sessionId) return [null, "UNAVAILABLE"];
    if (
      session.pendingTrackId &&
      (command.type === "voice.publish" ||
        command.type === "voice.subscribe" ||
        command.type === "voice.renegotiate")
    )
      return [null, "UNAVAILABLE"];
    switch (command.type) {
      case "voice.publish": {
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
        if (!authorized()) return [null, "FORBIDDEN"];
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
      case "voice.subscribe":
        return this.subscribe(
          command,
          { ...session, sessionId: session.sessionId },
          context,
        );
      case "voice.renegotiate":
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
      case "voice.mute": {
        if (
          !session.publicationId &&
          command.payload.micStatus !== "UNAVAILABLE"
        )
          return [null, "FORBIDDEN"];
        const payload = this.update(
          session,
          { micStatus: command.payload.micStatus, updatedAt: now },
          broadcast,
        );
        return [{ type: "voice.mute.updated", requestId, payload }, null];
      }
      case "voice.status": {
        const payload = this.update(
          session,
          { status: command.payload.status, updatedAt: now },
          broadcast,
        );
        return [{ type: "voice.status.updated", requestId, payload }, null];
      }
    }
  }

  private async subscribe(
    command: Extract<VoiceCommand, { type: "voice.subscribe" }>,
    session: StoredVoiceSession & { sessionId: string },
    context: CommandContext,
  ): Promise<Result<VoiceReply, ErrorCode>> {
    const { participantId, publicationId, remove } = command.payload;
    const existing = this.sessions.subscription(
      context.participantId,
      publicationId,
    );
    const { requestId } = command;
    if (session.awaitingAnswer) return [null, "FORBIDDEN"];
    if (remove) {
      if (existing)
        await this.providers.sfu().closeTracks(session.sessionId, [existing]);
      if (!context.authorized()) return [null, "FORBIDDEN"];
      this.sessions.dropSubscription(context.participantId, publicationId);
      return [{ type: "voice.subscribed", requestId, payload: null }, null];
    }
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
      if (!context.authorized()) return [null, "FORBIDDEN"];
      this.sessions.save(session);
      return [null, "NOT_FOUND"];
    }
    const mid = result.tracks[0].mid;
    if (!context.authorized()) return [null, "FORBIDDEN"];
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

  private update(
    session: StoredVoiceSession,
    changes: Partial<StoredVoiceSession>,
    broadcast: CommandContext["broadcast"],
  ) {
    const updated = { ...session, ...changes };
    this.sessions.save(updated);
    const payload = this.sessions.project(updated);
    broadcast({ type: "voice.participant.updated", payload });
    return payload;
  }
}
