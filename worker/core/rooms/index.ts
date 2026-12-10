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
import { cookieName, hashSession } from "../auth";
import CustomError from "../../utility-types/error";
import type { Env } from "../../types";
import RoomRepository from "./repository";
import { parseProtocolMessage } from "./protocol";
import { normalizeName, uniqueName } from "./utils";

const MAX_MESSAGE_BYTES = 16_384;

const roomParticipantSchema = participantSchema.extend({
  sessionHash: z.string().min(1),
  reconnectDeadline: z.number().nullable(),
});

type RoomParticipant = z.infer<typeof roomParticipantSchema>;

export interface RoomStatusView {
  roomId: string;
  status: "active" | "expired" | "full";
  expiresAt: number;
  participantCount: number;
  maxParticipants: number;
}

/** Authoritative coordinator for one room. All room mutations run through here. */
export class Room extends DurableObject<Env> {
  private readonly config: Config;
  private readonly repository: RoomRepository;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.config = new Config(env);
    this.repository = new RoomRepository(ctx.storage.sql);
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
    sessionHash: string,
    now: number,
  ): Promise<RoomSnapshot> {
    if (this.repository.readRoom()) {
      throw new CustomError(409, "ROOM_EXISTS", "Room already exists.");
    }

    const participant: RoomParticipant = {
      id: crypto.randomUUID(),
      displayName: normalizeName(displayName),
      role: "host",
      presence: "active",
      microphoneAvailable: null,
      sessionHash,
      reconnectDeadline: null,
    };
    const expiresAt = now + this.config.app.roomTtlSeconds * 1000;

    this.repository.initializeRoom(roomId, now, expiresAt);
    this.writeParticipant(participant, now);
    await this.ctx.storage.setAlarm(expiresAt);
    return this.snapshot(participant.id);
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
    sessionHash: string,
    now: number,
    microphoneAvailable = false,
  ): Promise<RoomSnapshot> {
    const room = this.repository.readRoom();
    if (!room || room.status !== "active" || room.expiresAt <= now) {
      throw new CustomError(410, "ROOM_EXPIRED", "This room link has expired.");
    }

    this.pruneExpired(now);
    const participants = this.participants();
    const existing = participants.find(
      (participant) =>
        participant.sessionHash === sessionHash &&
        (participant.reconnectDeadline === null ||
          participant.reconnectDeadline > now),
    );

    for (const expired of participants.filter(
      (participant) =>
        participant.sessionHash === sessionHash &&
        participant.reconnectDeadline !== null &&
        participant.reconnectDeadline <= now,
    )) {
      this.repository.deleteRecord(expired.id);
    }

    if (existing) {
      existing.presence = "active";
      existing.reconnectDeadline = null;
      existing.microphoneAvailable = microphoneAvailable;
      if (!participants.some((participant) => participant.role === "host")) {
        existing.role = "host";
      }
      this.writeParticipant(existing, this.recordCreatedAt(existing.id));
      await this.scheduleAlarm();
      this.broadcastParticipant(EVENTS.PARTICIPANT_UPDATED, existing);
      return this.snapshot(existing.id);
    }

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
      sessionHash,
      reconnectDeadline: null,
    };

    this.writeParticipant(participant, now);
    this.broadcastParticipant(EVENTS.PARTICIPANT_JOINED, participant);
    return this.snapshot(participant.id);
  }

  public async restore(
    sessionHash: string,
    now: number,
  ): Promise<RoomSnapshot> {
    const room = this.repository.readRoom();
    if (!room || room.status !== "active" || room.expiresAt <= now) {
      throw new CustomError(410, "ROOM_EXPIRED", "This room link has expired.");
    }

    this.pruneExpired(now);
    const participant = this.participants().find(
      (entry) => entry.sessionHash === sessionHash,
    );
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

    participant.presence = "active";
    participant.reconnectDeadline = null;
    if (!this.participants().some((entry) => entry.role === "host")) {
      participant.role = "host";
    }
    this.writeParticipant(participant, this.recordCreatedAt(participant.id));
    await this.scheduleAlarm();
    this.broadcastParticipant(EVENTS.PARTICIPANT_UPDATED, participant);
    return this.snapshot(participant.id);
  }

  public async leave(sessionHash: string): Promise<void> {
    const participant = this.participants().find(
      (entry) => entry.sessionHash === sessionHash,
    );
    if (!participant) return;
    this.removeParticipant(participant);
    await this.scheduleAlarm();
  }

  public async fetch(request: Request): Promise<Response> {
    const sessionHash = await this.sessionHashFromRequest(request);
    if (!sessionHash) {
      return this.jsonError(
        401,
        "SESSION_INVALID",
        "Your room session has ended.",
      );
    }

    let snapshot: RoomSnapshot;
    try {
      snapshot = await this.restore(sessionHash, Date.now());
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

    const participant = this.socketParticipant(socket);
    if (participant) {
      this.removeParticipant(participant);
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
    const { id, displayName, role, presence, microphoneAvailable } =
      participant;
    return { id, displayName, role, presence, microphoneAvailable };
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
  }

  private async scheduleAlarm(): Promise<void> {
    const room = this.repository.readRoom();
    if (!room) return;
    const reconnectDeadlines = this.participants().flatMap((participant) =>
      participant.reconnectDeadline === null
        ? []
        : [participant.reconnectDeadline],
    );
    await this.ctx.storage.setAlarm(
      Math.min(room.expiresAt, ...reconnectDeadlines),
    );
  }

  private async sessionHashFromRequest(
    request: Request,
  ): Promise<string | null> {
    const roomId = this.repository.readRoomId();
    if (!roomId) return null;
    const prefix = `${cookieName(roomId)}=`;
    const cookie = request.headers
      .get("Cookie")
      ?.split(";")
      .map((item) => item.trim())
      .find((item) => item.startsWith(prefix));
    const token = cookie?.slice(prefix.length);
    return token ? hashSession(token) : null;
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
