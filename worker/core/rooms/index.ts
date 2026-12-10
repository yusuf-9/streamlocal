import { DurableObject } from "cloudflare:workers";
import { z } from "zod";
import {
  participantSchema,
  type Participant,
  type RoomSnapshot,
} from "../../../src/shared/rest";
import {
  EVENTS,
  PROTOCOL_VERSION,
  type ServerToClientMessage,
} from "../../../src/shared/ws";
import Config from "../config";
import SessionService, { TokenError } from "../auth";
import CustomError from "../../utility-types/error";
import type { Env } from "../../types";
import RoomRepository from "./repository";
import { parseProtocolMessage } from "./protocol";
import { normalizeName, uniqueName } from "./utils";
import {
  CloudflareRealtimeSfu,
  type SfuDescription,
} from "../../services/realtime-sfu";

const MAX_MESSAGE_BYTES = 16_384;

const roomParticipantSchema = participantSchema.extend({
  reconnectDeadline: z.number().nullable(),
  audioSessionId: z.string().nullable().default(null),
  microphoneMuted: z.boolean().default(true),
  isSpeaking: z.boolean().default(false),
});

type RoomParticipant = z.infer<typeof roomParticipantSchema>;

const DEPARTED_RECORD_TYPE = "departed";
const AUDIO_RECEIVER_RECORD_TYPE = "audio-receiver";
const AUDIO_TRACK_NAME = "microphone";
const CHAT_RECORD_TYPE = "chat";
const CHAT_HISTORY_LIMIT = 500;
const CHAT_PAGE_SIZE = 50;

const chatRecordSchema = z.object({
  id: z.string().uuid(),
  participantId: z.string().uuid(),
  displayName: z.string().min(1).max(40),
  text: z.string().min(1).max(4000),
  createdAt: z.number().int().nonnegative(),
});

function normalizeChatText(text: string): string {
  return Array.from(text.normalize("NFKC"))
    .filter((character) => {
      const point = character.codePointAt(0) ?? 0;
      return point >= 32 || character === "\n" || character === "\t";
    })
    .join("")
    .trim();
}

function audioReceiverRecordId(participantId: string): string {
  return `audio-receiver:${participantId}`;
}

/** How long a deliberate page departure can be undone by a refresh. */
const DEPARTED_RESUME_WINDOW_MS = 30_000;

const departedParticipantSchema = z.object({
  participant: roomParticipantSchema,
  joinedAt: z.number(),
});

type DepartedParticipant = z.infer<typeof departedParticipantSchema>;

function departedRecordId(participantId: string): string {
  return `${DEPARTED_RECORD_TYPE}:${participantId}`;
}

export interface RoomStatusView {
  roomId: string;
  status: "active" | "expired" | "full";
  expiresAt: number;
  participantCount: number;
  maxParticipants: number;
}

/** A room snapshot paired with the participant's signed session token. */
export interface RoomAccess {
  snapshot: RoomSnapshot;
  token: string;
}

/** Authoritative coordinator for one room. All room mutations run through here. */
export class Room extends DurableObject<Env> {
  private readonly config: Config;
  private readonly repository: RoomRepository;
  private readonly sessions: SessionService;
  private audioMutationQueue: Promise<void> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.config = new Config(env);
    this.repository = new RoomRepository(ctx.storage.sql);
    this.sessions = new SessionService(this.config.jwt.secret);
  }

  public async initializeDevelopmentRoom(roomId: string): Promise<void> {
    const now = Date.now();
    const expiresAt = now + this.config.app.roomTtlSeconds * 1000;
    this.repository.initializeRoom(roomId, now, expiresAt);
    await this.ctx.storage.setAlarm(expiresAt);
  }

  public async createRoom(
    roomId: string,
    displayName: string,
    now: number,
  ): Promise<RoomAccess> {
    if (this.repository.readRoom()) {
      throw new CustomError(409, "ROOM_EXISTS", "Room already exists.");
    }

    const participant: RoomParticipant = {
      id: crypto.randomUUID(),
      displayName: normalizeName(displayName),
      role: "host",
      presence: "active",
      microphoneAvailable: null,
      reconnectDeadline: null,
      audioSessionId: null,
      microphoneMuted: true,
      isSpeaking: false,
    };
    const expiresAt = now + this.config.app.roomTtlSeconds * 1000;

    this.repository.initializeRoom(roomId, now, expiresAt);
    this.writeParticipant(participant, now);
    await this.ctx.storage.setAlarm(expiresAt);
    return {
      snapshot: this.snapshot(participant.id),
      token: await this.issueToken(participant.id, expiresAt, now),
    };
  }

  public getStatus(now: number): RoomStatusView {
    const room = this.repository.readRoom();
    if (!room) {
      throw new CustomError(
        404,
        "ROOM_NOT_FOUND",
        "This room link is invalid.",
      );
    }
    if (room.expiresAt <= now || room.status === "expired") {
      return {
        roomId: room.roomId,
        status: "expired",
        expiresAt: room.expiresAt,
        participantCount: 0,
        maxParticipants: this.config.app.maxParticipants,
      };
    }

    this.pruneExpired(now);
    const participants = this.activeParticipants(now);
    return {
      roomId: room.roomId,
      status:
        participants.length >= this.config.app.maxParticipants
          ? "full"
          : "active",
      expiresAt: room.expiresAt,
      participantCount: participants.length,
      maxParticipants: this.config.app.maxParticipants,
    };
  }

  public async join(
    displayName: string,
    now: number,
    microphoneAvailable = false,
  ): Promise<RoomAccess> {
    const room = this.repository.readRoom();
    if (!room || room.status !== "active" || room.expiresAt <= now) {
      throw new CustomError(410, "ROOM_EXPIRED", "This room link has expired.");
    }

    this.pruneExpired(now);
    const participants = this.participants();

    if (
      this.activeParticipants(now).length >= this.config.app.maxParticipants
    ) {
      throw new CustomError(
        409,
        "ROOM_FULL",
        `This room has reached its ${this.config.app.maxParticipants} participant limit.`,
      );
    }

    const name = uniqueName(
      normalizeName(displayName),
      participants.map((participant) => participant.displayName),
    );
    const participant: RoomParticipant = {
      id: crypto.randomUUID(),
      displayName: name,
      role: participants.some((entry) => entry.role === "host")
        ? "viewer"
        : "host",
      presence: "active",
      microphoneAvailable,
      reconnectDeadline: null,
      audioSessionId: null,
      microphoneMuted: true,
      isSpeaking: false,
    };

    this.writeParticipant(participant, now);
    this.broadcastParticipant(EVENTS.PARTICIPANT_JOINED, participant);
    return {
      snapshot: this.snapshot(participant.id),
      token: await this.issueToken(participant.id, room.expiresAt, now),
    };
  }

  public async restore(token: string, now: number): Promise<RoomSnapshot> {
    const participant = await this.authenticatedParticipant(token, now);
    await this.activateParticipant(participant);
    return this.snapshot(participant.id);
  }

  public async renew(token: string, now: number): Promise<RoomAccess> {
    const participant = await this.authenticatedParticipant(token, now);
    await this.activateParticipant(participant);
    const room = this.repository.readRoom();
    if (!room) {
      throw new CustomError(404, "ROOM_NOT_FOUND", "Room not found.");
    }
    return {
      snapshot: this.snapshot(participant.id),
      token: await this.issueToken(participant.id, room.expiresAt, now),
    };
  }

  public async leave(token: string, now: number): Promise<void> {
    const room = this.repository.readRoom();
    if (!room) return;

    let participantId: string;
    try {
      participantId = (await this.sessions.verifyToken(token, room.roomId, now))
        .participantId;
    } catch {
      return;
    }

    const participant = this.participants().find(
      (entry) => entry.id === participantId,
    );
    if (!participant) return;
    this.departParticipant(participant, now);
    await this.scheduleAlarm();
  }

  public async publishAudio(
    token: string,
    description: SfuDescription,
    mid: string,
    now: number,
  ) {
    const participant = await this.authenticatedParticipant(token, now);
    const sfu = new CloudflareRealtimeSfu(this.config);
    const { sessionId } = await sfu.createSession();
    const answer = await sfu.publishTracks(sessionId, description, [
      { mid, trackName: AUDIO_TRACK_NAME },
    ]);
    participant.audioSessionId = sessionId;
    participant.microphoneMuted = false;
    this.writeParticipant(participant, this.recordCreatedAt(participant.id));
    this.broadcastParticipant(EVENTS.PARTICIPANT_UPDATED, participant);
    return { sessionId, sessionDescription: answer };
  }

  public async subscribeAudio(token: string, restart: boolean, now: number) {
    return this.queueAudioMutation(() =>
      this.subscribeAudioLocked(token, restart, now),
    );
  }

  private async subscribeAudioLocked(
    token: string,
    restart: boolean,
    now: number,
  ) {
    const participant = await this.authenticatedParticipant(token, now);
    const publications = this.participants()
      .filter(
        (person) =>
          person.id !== participant.id &&
          person.presence === "active" &&
          person.audioSessionId !== null,
      )
      .map((person) => ({
        sessionId: person.audioSessionId as string,
        trackName: AUDIO_TRACK_NAME,
      }));
    const receiverRecord = this.repository
      .listRecords(AUDIO_RECEIVER_RECORD_TYPE)
      .find(
        (record) => record.recordId === audioReceiverRecordId(participant.id),
      );
    const current = z
      .object({
        sessionId: z.string(),
        publicationSessionIds: z.array(z.string()),
        pending: z.boolean().default(false),
      })
      .safeParse(receiverRecord?.payload);
    if (publications.length === 0) {
      if (restart && current.success && receiverRecord)
        this.repository.deleteRecord(receiverRecord.recordId);
      return {
        sessionId: restart
          ? null
          : current.success
            ? current.data.sessionId
            : null,
        sessionDescription: null,
        tracks: [],
      };
    }
    const existingIds =
      current.success && !restart ? current.data.publicationSessionIds : [];
    const newPublications = publications.filter(
      (publication) => !existingIds.includes(publication.sessionId),
    );
    if (!restart && current.success && newPublications.length === 0) {
      return {
        sessionId: current.data.sessionId,
        sessionDescription: null,
        tracks: [],
      };
    }
    if (!restart && current.success && current.data.pending) {
      throw new CustomError(
        409,
        "AUDIO_NEGOTIATION_PENDING",
        "A voice negotiation is still pending.",
      );
    }
    const sfu = new CloudflareRealtimeSfu(this.config);
    const sessionId =
      current.success && !restart
        ? current.data.sessionId
        : (await sfu.createSession()).sessionId;
    const result = await sfu.subscribeTracks(
      sessionId,
      restart ? publications : newPublications,
    );
    this.repository.writeRecord({
      recordId: audioReceiverRecordId(participant.id),
      recordType: AUDIO_RECEIVER_RECORD_TYPE,
      payload: {
        sessionId,
        publicationSessionIds: restart
          ? publications.map((item) => item.sessionId)
          : [...existingIds, ...newPublications.map((item) => item.sessionId)],
        pending: true,
      },
      createdAt: now,
    });
    return { sessionId, ...result };
  }

  public async answerAudioSubscription(
    token: string,
    sessionId: string,
    description: SfuDescription,
    now: number,
  ): Promise<void> {
    return this.queueAudioMutation(() =>
      this.answerAudioSubscriptionLocked(token, sessionId, description, now),
    );
  }

  private async answerAudioSubscriptionLocked(
    token: string,
    sessionId: string,
    description: SfuDescription,
    now: number,
  ): Promise<void> {
    const participant = await this.authenticatedParticipant(token, now);
    const receiver = this.repository
      .listRecords(AUDIO_RECEIVER_RECORD_TYPE)
      .find(
        (record) => record.recordId === audioReceiverRecordId(participant.id),
      );
    const parsed = z
      .object({
        sessionId: z.string(),
        publicationSessionIds: z.array(z.string()),
        pending: z.boolean().default(false),
      })
      .safeParse(receiver?.payload);
    if (!receiver || !parsed.success || parsed.data.sessionId !== sessionId) {
      throw new CustomError(
        403,
        "AUDIO_SESSION_INVALID",
        "Audio session is no longer active.",
      );
    }
    if (!parsed.data.pending) return;
    await new CloudflareRealtimeSfu(this.config).renegotiate(
      sessionId,
      description,
    );
    this.repository.writeRecord({
      ...receiver,
      payload: { ...parsed.data, pending: false },
    });
  }

  private queueAudioMutation<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.audioMutationQueue.then(operation);
    this.audioMutationQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  public async updateMicrophoneMute(
    token: string,
    muted: boolean,
    now: number,
  ): Promise<void> {
    const participant = await this.authenticatedParticipant(token, now);
    await this.updateMicrophoneMuteForParticipant(participant, muted);
  }

  public async updateSpeaking(
    token: string,
    isSpeaking: boolean,
    now: number,
  ): Promise<void> {
    const participant = await this.authenticatedParticipant(token, now);
    if (participant.audioSessionId)
      await this.updateSpeakingForParticipant(
        participant,
        isSpeaking && !participant.microphoneMuted,
      );
  }

  private async updateSpeakingForParticipant(
    participant: RoomParticipant,
    isSpeaking: boolean,
  ): Promise<void> {
    if (participant.isSpeaking === isSpeaking) return;
    participant.isSpeaking = isSpeaking;
    this.writeParticipant(participant, this.recordCreatedAt(participant.id));
    this.broadcastParticipant(EVENTS.PARTICIPANT_UPDATED, participant);
  }

  private async updateMicrophoneMuteForParticipant(
    participant: RoomParticipant,
    muted: boolean,
  ): Promise<void> {
    participant.microphoneMuted = muted;
    if (muted) participant.isSpeaking = false;
    this.writeParticipant(participant, this.recordCreatedAt(participant.id));
    this.broadcastParticipant(EVENTS.PARTICIPANT_UPDATED, participant);
  }

  public async listAudioPublications(token: string, now: number) {
    await this.authenticatedParticipant(token, now);
    return this.participants()
      .filter((participant) => participant.audioSessionId !== null)
      .map((participant) => ({
        participantId: participant.id,
        sessionId: participant.audioSessionId as string,
        muted: participant.microphoneMuted,
      }));
  }

  public async chatHistory(token: string, cursor: string | null, now: number) {
    await this.authenticatedParticipant(token, now);
    const parsedCursor = cursor
      ? /^(\d+):([a-f0-9-]{36})$/i.exec(cursor)
      : null;
    if (cursor && !parsedCursor) {
      throw new CustomError(
        400,
        "CHAT_CURSOR_INVALID",
        "Chat cursor is invalid.",
      );
    }
    const before = parsedCursor
      ? {
          createdAt: Number(parsedCursor[1]),
          id: parsedCursor[2].toLowerCase(),
        }
      : null;
    const messages = this.chatMessages()
      .filter(
        (message) =>
          !before ||
          message.createdAt < before.createdAt ||
          (message.createdAt === before.createdAt && message.id < before.id),
      )
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    const page = messages.slice(-CHAT_PAGE_SIZE);
    return {
      messages: page,
      nextCursor:
        messages.length > page.length && page.length
          ? `${page[0].createdAt}:${page[0].id}`
          : null,
    };
  }

  public async sendChatMessage(
    token: string,
    rawText: string,
    clientMessageId: string,
    now: number,
  ) {
    const participant = await this.authenticatedParticipant(token, now);
    return this.sendChatMessageForParticipant(
      participant,
      rawText,
      clientMessageId,
      now,
    );
  }

  private async sendChatMessageForParticipant(
    participant: RoomParticipant,
    rawText: string,
    clientMessageId: string,
    now: number,
  ) {
    const text = normalizeChatText(rawText);
    if (!text || Array.from(text).length > this.config.app.chatMaxLength) {
      throw new CustomError(
        400,
        "CHAT_INVALID",
        `Messages must be 1 to ${this.config.app.chatMaxLength} characters.`,
      );
    }
    const recent = this.chatMessages().filter(
      (message) =>
        message.participantId === participant.id &&
        message.createdAt >
          now - this.config.app.chatRateLimitWindowSeconds * 1000,
    );
    if (recent.length >= this.config.app.chatRateLimitCount) {
      throw new CustomError(
        429,
        "CHAT_RATE_LIMITED",
        "You’re sending messages too quickly. Try again shortly.",
      );
    }
    const message = {
      id: crypto.randomUUID(),
      participantId: participant.id,
      displayName: participant.displayName,
      text,
      createdAt: now,
    };
    this.repository.writeRecord({
      recordId: `chat:${message.id}`,
      recordType: CHAT_RECORD_TYPE,
      payload: message,
      createdAt: now,
    });
    const all = this.repository.listRecords(CHAT_RECORD_TYPE);
    for (const old of all.slice(
      0,
      Math.max(0, all.length - CHAT_HISTORY_LIMIT),
    )) {
      this.repository.deleteRecord(old.recordId);
    }
    for (const socket of this.ctx.getWebSockets()) {
      const connected = socket.deserializeAttachment() as {
        participantId?: string;
      } | null;
      try {
        socket.send(
          JSON.stringify({
            version: PROTOCOL_VERSION,
            type: EVENTS.CHAT_MESSAGE,
            message,
            ...(connected?.participantId === participant.id
              ? { clientMessageId }
              : {}),
          } satisfies ServerToClientMessage),
        );
      } catch {
        socket.close();
      }
    }
    return message;
  }

  private chatMessages() {
    return this.repository.listRecords(CHAT_RECORD_TYPE).flatMap((record) => {
      const parsed = chatRecordSchema.safeParse(record.payload);
      return parsed.success ? [parsed.data] : [];
    });
  }

  public async fetch(request: Request): Promise<Response> {
    const token = this.sessions.readSocketToken(request);
    if (!token) {
      return this.jsonError(
        401,
        "SESSION_INVALID",
        "Your room session has ended.",
      );
    }

    let snapshot: RoomSnapshot;
    try {
      snapshot = await this.restore(token, Date.now());
    } catch (error) {
      return this.jsonError(
        error instanceof CustomError ? error.statusCode : 401,
        error instanceof CustomError ? error.code : "SESSION_INVALID",
        error instanceof Error ? error.message : "Your room session has ended.",
      );
    }

    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return this.jsonError(
        426,
        "UPGRADE_REQUIRED",
        "WebSocket upgrade required.",
      );
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ participantId: snapshot.selfParticipantId });
    server.send(
      JSON.stringify({
        version: PROTOCOL_VERSION,
        type: EVENTS.ROOM_SNAPSHOT,
        snapshot,
      } satisfies ServerToClientMessage),
    );
    return new Response(null, { status: 101, webSocket: client });
  }

  public async webSocketMessage(
    socket: WebSocket,
    data: string | ArrayBuffer,
  ): Promise<void> {
    const sizeBytes =
      typeof data === "string"
        ? new TextEncoder().encode(data).byteLength
        : data.byteLength;
    if (sizeBytes > MAX_MESSAGE_BYTES) {
      return this.sendError(
        socket,
        "MESSAGE_TOO_LARGE",
        "Message exceeds the protocol limit.",
      );
    }
    if (typeof data !== "string") {
      return this.sendError(
        socket,
        "INVALID_MESSAGE",
        "Only text messages are supported.",
      );
    }

    const parsed = parseProtocolMessage(data);
    if (!parsed.ok) return this.sendError(socket, parsed.code, parsed.message);

    if (parsed.message.type === EVENTS.ROOM_RESUME) {
      const participant = this.socketParticipant(socket);
      if (participant) {
        socket.send(
          JSON.stringify({
            version: PROTOCOL_VERSION,
            type: EVENTS.ROOM_SNAPSHOT,
            snapshot: this.snapshot(participant.id),
          } satisfies ServerToClientMessage),
        );
      }
      return;
    }

    if (parsed.message.type === EVENTS.AUDIO_MUTE) {
      const participant = this.socketParticipant(socket);
      if (participant?.audioSessionId)
        await this.updateMicrophoneMuteForParticipant(
          participant,
          parsed.message.muted,
        );
      else if (participant)
        this.sendError(
          socket,
          "AUDIO_NOT_PUBLISHED",
          "Enable your microphone before changing mute state.",
        );
      return;
    }

    if (parsed.message.type === EVENTS.AUDIO_ACTIVITY) {
      const participant = this.socketParticipant(socket);
      if (participant)
        await this.updateSpeakingForParticipant(
          participant,
          parsed.message.isSpeaking && !participant.microphoneMuted,
        );
      return;
    }

    if (parsed.message.type === EVENTS.CHAT_SEND) {
      const participant = this.socketParticipant(socket);
      if (!participant) return;
      try {
        const message = await this.sendChatMessageForParticipant(
          participant,
          parsed.message.text,
          parsed.message.clientMessageId,
          Date.now(),
        );
        socket.send(
          JSON.stringify({
            version: PROTOCOL_VERSION,
            type: EVENTS.CHAT_ACK,
            clientMessageId: parsed.message.clientMessageId,
            message,
          } satisfies ServerToClientMessage),
        );
      } catch (error) {
        socket.send(
          JSON.stringify({
            version: PROTOCOL_VERSION,
            type: EVENTS.ERROR,
            code: error instanceof CustomError ? error.code : "CHAT_FAILED",
            message:
              error instanceof CustomError
                ? error.message
                : "Message could not be sent.",
            clientMessageId: parsed.message.clientMessageId,
          } satisfies ServerToClientMessage),
        );
      }
      return;
    }

    const participant = this.socketParticipant(socket);
    if (participant) {
      this.departParticipant(participant, Date.now());
      await this.scheduleAlarm();
    }
  }

  public async webSocketClose(socket: WebSocket): Promise<void> {
    const participant = this.socketParticipant(socket);
    const hasOtherSocket = this.ctx.getWebSockets().some((connectedSocket) => {
      if (connectedSocket === socket) return false;
      const connected = connectedSocket.deserializeAttachment() as {
        participantId?: string;
      } | null;
      return connected?.participantId === participant?.id;
    });

    if (participant && participant.presence === "active" && !hasOtherSocket) {
      participant.presence = "reconnecting";
      participant.audioSessionId = null;
      participant.microphoneMuted = true;
      participant.isSpeaking = false;
      participant.reconnectDeadline =
        Date.now() + this.config.app.reconnectGraceSeconds * 1000;
      this.writeParticipant(participant, this.recordCreatedAt(participant.id));
      this.broadcastParticipant(EVENTS.PARTICIPANT_UPDATED, participant);
      await this.scheduleAlarm();
    }
    socket.close();
  }

  public async webSocketError(socket: WebSocket): Promise<void> {
    await this.webSocketClose(socket);
  }

  public async alarm(): Promise<void> {
    const room = this.repository.readRoom();
    if (!room) return;

    const now = Date.now();
    if (room.expiresAt <= now) {
      this.repository.updateRoomStatus("expired");
      for (const socket of this.ctx.getWebSockets()) {
        socket.close(1001, "Room expired");
      }
      for (const participant of this.participants()) {
        this.repository.deleteRecord(participant.id);
      }
      for (const record of this.repository.listRecords(DEPARTED_RECORD_TYPE)) {
        this.repository.deleteRecord(record.recordId);
      }
      for (const record of this.repository.listRecords(CHAT_RECORD_TYPE)) {
        this.repository.deleteRecord(record.recordId);
      }
      return;
    }

    this.pruneExpired(now);
    await this.scheduleAlarm();
  }

  private participants(): RoomParticipant[] {
    return this.repository.listRecords("participant").flatMap((record) => {
      const parsed = roomParticipantSchema.safeParse(record.payload);
      return parsed.success ? [parsed.data] : [];
    });
  }

  private activeParticipants(now: number): RoomParticipant[] {
    return this.participants().filter(
      (participant) =>
        participant.reconnectDeadline === null ||
        participant.reconnectDeadline > now,
    );
  }

  private snapshot(selfParticipantId: string): RoomSnapshot {
    const room = this.repository.readRoom();
    if (!room) {
      throw new CustomError(404, "ROOM_NOT_FOUND", "Room not found.");
    }
    const participants = this.participants();
    const host = participants.find(
      (participant) => participant.role === "host",
    );
    if (!host) {
      throw new CustomError(
        500,
        "ROOM_STATE_INVALID",
        "Room state is unavailable.",
      );
    }

    return {
      roomId: room.roomId,
      maxParticipants: this.config.app.maxParticipants,
      createdAt: room.createdAt,
      expiresAt: room.expiresAt,
      hostParticipantId: host.id,
      participants: participants.map((participant) =>
        this.summary(participant),
      ),
      selfParticipantId,
    };
  }

  private broadcastParticipant(
    type:
      | typeof EVENTS.PARTICIPANT_JOINED
      | typeof EVENTS.PARTICIPANT_UPDATED
      | typeof EVENTS.PARTICIPANT_LEFT,
    participant: RoomParticipant,
  ): void {
    const message = JSON.stringify({
      version: PROTOCOL_VERSION,
      type,
      participant: this.summary(participant),
    } satisfies ServerToClientMessage);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(message);
      } catch {
        socket.close();
      }
    }
  }

  private summary(participant: RoomParticipant): Participant {
    const {
      id,
      displayName,
      role,
      presence,
      microphoneAvailable,
      audioSessionId,
      microphoneMuted,
    } = participant;
    return {
      id,
      displayName,
      role,
      presence,
      microphoneAvailable,
      audioSessionId,
      microphoneMuted,
      isSpeaking: participant.isSpeaking,
    };
  }

  private writeParticipant(
    participant: RoomParticipant,
    createdAt: number,
  ): void {
    this.repository.writeRecord({
      recordId: participant.id,
      recordType: "participant",
      payload: participant,
      createdAt,
    });
  }

  private recordCreatedAt(recordId: string): number {
    return (
      this.repository
        .listRecords("participant")
        .find((record) => record.recordId === recordId)?.createdAt ?? Date.now()
    );
  }

  private promoteHost(): void {
    const records = this.repository
      .listRecords("participant")
      .sort((left, right) => left.createdAt - right.createdAt);
    for (const record of records) {
      const parsed = roomParticipantSchema.safeParse(record.payload);
      if (!parsed.success || parsed.data.presence !== "active") continue;
      parsed.data.role = "host";
      this.repository.writeRecord({ ...record, payload: parsed.data });
      this.broadcastParticipant(EVENTS.PARTICIPANT_UPDATED, parsed.data);
      return;
    }
  }

  private removeParticipant(participant: RoomParticipant): void {
    this.repository.deleteRecord(participant.id);
    this.repository.deleteRecord(audioReceiverRecordId(participant.id));
    if (participant.role === "host") this.promoteHost();
    this.broadcastParticipant(EVENTS.PARTICIPANT_LEFT, participant);
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment() as {
        participantId?: string;
      } | null;
      if (attachment?.participantId === participant.id) {
        socket.close(1000, "Participant left");
      }
    }
  }

  /**
   * Removes the participant immediately but keeps a short-lived record so a
   * page refresh with the same session token can restore them.
   */
  private departParticipant(participant: RoomParticipant, now: number): void {
    this.repository.writeRecord({
      recordId: departedRecordId(participant.id),
      recordType: DEPARTED_RECORD_TYPE,
      payload: {
        participant,
        joinedAt: this.recordCreatedAt(participant.id),
      } satisfies DepartedParticipant,
      createdAt: now,
    });
    this.removeParticipant(participant);
  }

  private reviveDepartedParticipant(
    participantId: string,
    now: number,
  ): RoomParticipant | null {
    const record = this.repository
      .listRecords(DEPARTED_RECORD_TYPE)
      .find((entry) => entry.recordId === departedRecordId(participantId));
    if (!record) return null;

    if (record.createdAt + DEPARTED_RESUME_WINDOW_MS <= now) {
      this.repository.deleteRecord(record.recordId);
      return null;
    }

    const parsed = departedParticipantSchema.safeParse(record.payload);
    if (!parsed.success) {
      this.repository.deleteRecord(record.recordId);
      return null;
    }

    if (
      this.activeParticipants(now).length >= this.config.app.maxParticipants
    ) {
      return null;
    }

    const participant = parsed.data.participant;
    participant.presence = "active";
    participant.reconnectDeadline = null;
    participant.audioSessionId = null;
    participant.microphoneMuted = true;
    participant.isSpeaking = false;
    // Another participant may have been promoted while this one was departed.
    if (
      participant.role === "host" &&
      this.participants().some((entry) => entry.role === "host")
    ) {
      participant.role = "viewer";
    }
    this.repository.writeRecord({
      recordId: participant.id,
      recordType: "participant",
      payload: participant,
      createdAt: parsed.data.joinedAt,
    });
    this.repository.deleteRecord(record.recordId);
    return participant;
  }

  private pruneExpired(now: number): void {
    for (const participant of this.participants()) {
      if (
        participant.reconnectDeadline === null ||
        participant.reconnectDeadline > now
      ) {
        continue;
      }
      this.repository.deleteRecord(participant.id);
      if (participant.role === "host") this.promoteHost();
      this.broadcastParticipant(EVENTS.PARTICIPANT_LEFT, participant);
    }

    for (const record of this.repository.listRecords(DEPARTED_RECORD_TYPE)) {
      if (record.createdAt + DEPARTED_RESUME_WINDOW_MS <= now) {
        this.repository.deleteRecord(record.recordId);
      }
    }
  }

  private async scheduleAlarm(): Promise<void> {
    const room = this.repository.readRoom();
    if (!room) return;
    const reconnectDeadlines = this.participants().flatMap((participant) =>
      participant.reconnectDeadline === null
        ? []
        : [participant.reconnectDeadline],
    );
    const departureDeadlines = this.repository
      .listRecords(DEPARTED_RECORD_TYPE)
      .map((record) => record.createdAt + DEPARTED_RESUME_WINDOW_MS);
    await this.ctx.storage.setAlarm(
      Math.min(room.expiresAt, ...reconnectDeadlines, ...departureDeadlines),
    );
  }

  private async issueToken(
    participantId: string,
    expiresAt: number,
    now: number,
  ): Promise<string> {
    const roomId = this.repository.readRoomId();
    if (!roomId) {
      throw new CustomError(404, "ROOM_NOT_FOUND", "Room not found.");
    }
    return this.sessions.createToken({ roomId, participantId }, expiresAt, now);
  }

  private async authenticatedParticipant(
    token: string,
    now: number,
  ): Promise<RoomParticipant> {
    const room = this.repository.readRoom();
    if (!room || room.status !== "active" || room.expiresAt <= now) {
      throw new CustomError(410, "ROOM_EXPIRED", "This room link has expired.");
    }

    let participantId: string;
    try {
      participantId = (await this.sessions.verifyToken(token, room.roomId, now))
        .participantId;
    } catch (error) {
      if (error instanceof TokenError) {
        throw new CustomError(401, error.code, error.message);
      }
      throw error;
    }

    this.pruneExpired(now);
    const active = this.participants().find(
      (entry) => entry.id === participantId,
    );
    const participant =
      active ?? this.reviveDepartedParticipant(participantId, now);
    if (!participant) {
      throw new CustomError(
        401,
        "SESSION_INVALID",
        "Your room session has ended.",
      );
    }
    if (
      participant.reconnectDeadline !== null &&
      participant.reconnectDeadline <= now
    ) {
      throw new CustomError(
        401,
        "SESSION_EXPIRED",
        "Your room session has ended.",
      );
    }
    return participant;
  }

  private async activateParticipant(
    participant: RoomParticipant,
  ): Promise<void> {
    participant.presence = "active";
    participant.reconnectDeadline = null;
    if (!this.participants().some((entry) => entry.role === "host")) {
      participant.role = "host";
    }
    this.writeParticipant(participant, this.recordCreatedAt(participant.id));
    await this.scheduleAlarm();
    this.broadcastParticipant(EVENTS.PARTICIPANT_UPDATED, participant);
  }

  private socketParticipant(socket: WebSocket): RoomParticipant | undefined {
    const attachment = socket.deserializeAttachment() as {
      participantId?: string;
    } | null;
    return this.participants().find(
      (entry) => entry.id === attachment?.participantId,
    );
  }

  private sendError(socket: WebSocket, code: string, message: string): void {
    socket.send(
      JSON.stringify({
        version: PROTOCOL_VERSION,
        type: EVENTS.ERROR,
        code,
        message,
      } satisfies ServerToClientMessage),
    );
  }

  private jsonError(status: number, code: string, message: string): Response {
    return Response.json(
      { version: 1, error: { code, message } },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
