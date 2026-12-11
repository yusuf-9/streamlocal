import {
  EVENTS,
  PROTOCOL_VERSION,
  type ServerToClientMessage,
} from "../../../src/shared/ws";
import type { Participant, RoomSnapshot } from "../../../src/shared/rest";
import type Config from "../config";
import SessionService, { TokenError } from "../auth";
import CustomError from "../../utility-types/error";
import { readSocketParticipantId } from "./attachment";
import type RoomRepository from "./repository";
import {
  CHAT_RECORD_TYPE,
  DEPARTED_RECORD_TYPE,
  DEPARTED_RESUME_WINDOW_MS,
  audioReceiverRecordId,
  departedParticipantSchema,
  departedRecordId,
  roomParticipantSchema,
  type DepartedParticipant,
  type RoomParticipant,
} from "./records";

type SocketContext = Pick<
  DurableObjectState,
  "acceptWebSocket" | "getWebSockets" | "storage"
>;

/** Participant records, snapshots, and the room alarm. */
export default class ParticipantDirectory {
  /** Room video fills this in after construction. Empty rooms have no video. */
  public videoView: () => RoomSnapshot["video"] = () => null;

  /** Deletes an incomplete upload when the uploading host is removed. */
  public onHostRemoved: () => void = () => undefined;

  /** Clears the host-disconnect countdown when that host is active again. */
  public onHostActivated: (participant: RoomParticipant) => void = () =>
    undefined;

  /** Deletes the room prefix when the room expires. */
  public onRoomExpired: () => void = () => undefined;

  /** Extra alarm times, such as the upload-buffer watermark. */
  public mediaDeadlines: () => number[] = () => [];

  /** Runs upload-buffer checks when a scheduled alarm fires. */
  public onAlarm: () => void = () => undefined;

  constructor(
    readonly config: Config,
    readonly repository: RoomRepository,
    readonly sessions: SessionService,
    readonly ctx: SocketContext,
    readonly clock: () => number,
  ) {}

  public departedDisplayNames(): string[] {
    return this.repository
      .listRecords(DEPARTED_RECORD_TYPE)
      .flatMap((record) => {
        const parsed = departedParticipantSchema.safeParse(record.payload);
        return parsed.success ? [parsed.data.participant.displayName] : [];
      });
  }

  public participants(): RoomParticipant[] {
    return this.repository.listRecords("participant").flatMap((record) => {
      const parsed = roomParticipantSchema.safeParse(record.payload);
      return parsed.success ? [parsed.data] : [];
    });
  }

  public activeParticipants(now: number): RoomParticipant[] {
    return this.participants().filter(
      (participant) =>
        participant.reconnectDeadline === null ||
        participant.reconnectDeadline > now,
    );
  }

  public snapshot(selfParticipantId: string): RoomSnapshot {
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
      video: this.videoView(),
    };
  }

  public broadcast(message: ServerToClientMessage): void {
    const text = JSON.stringify(message);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(text);
      } catch {
        socket.close();
      }
    }
  }

  public broadcastSnapshots(): void {
    for (const socket of this.ctx.getWebSockets()) {
      const participant = this.socketParticipant(socket);
      if (!participant) continue;
      this.send(socket, {
        version: PROTOCOL_VERSION,
        type: EVENTS.ROOM_SNAPSHOT,
        snapshot: this.snapshot(participant.id),
      });
    }
  }

  public broadcastParticipant(
    type:
      | typeof EVENTS.PARTICIPANT_JOINED
      | typeof EVENTS.PARTICIPANT_UPDATED
      | typeof EVENTS.PARTICIPANT_LEFT,
    participant: RoomParticipant,
  ): void {
    this.broadcast({
      version: PROTOCOL_VERSION,
      type,
      participant: this.summary(participant),
    });
  }

  private send(socket: WebSocket, message: ServerToClientMessage): void {
    try {
      socket.send(JSON.stringify(message));
    } catch {
      socket.close();
    }
  }

  public writeParticipant(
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

  public recordCreatedAt(recordId: string): number {
    return (
      this.repository
        .listRecords("participant")
        .find((record) => record.recordId === recordId)?.createdAt ??
      this.clock()
    );
  }

  public promoteHost(): void {
    const now = this.clock();
    const records = this.repository
      .listRecords("participant")
      .sort((left, right) => left.createdAt - right.createdAt);
    for (const record of records) {
      const parsed = roomParticipantSchema.safeParse(record.payload);
      if (!parsed.success) continue;
      const deadline = parsed.data.reconnectDeadline;
      if (deadline !== null && deadline <= now) continue;
      parsed.data.role = "host";
      this.repository.writeRecord({ ...record, payload: parsed.data });
      this.broadcastParticipant(EVENTS.PARTICIPANT_UPDATED, parsed.data);
      return;
    }
  }

  public removeParticipant(participant: RoomParticipant): void {
    this.repository.deleteRecord(participant.id);
    this.repository.deleteRecord(audioReceiverRecordId(participant.id));
    if (participant.role === "host") {
      this.onHostRemoved();
      this.promoteHost();
    }
    this.broadcastParticipant(EVENTS.PARTICIPANT_LEFT, participant);
    for (const socket of this.ctx.getWebSockets()) {
      if (readSocketParticipantId(socket) === participant.id) {
        socket.close(1000, "Participant left");
      }
    }
  }

  /**
   * Removes the participant immediately but keeps a short-lived record so a
   * page refresh with the same session token can restore them.
   */
  public departParticipant(participant: RoomParticipant, now: number): void {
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

  public reviveDepartedParticipant(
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
    participant.isSpeaking = false;
    if (participant.role === "host") {
      const currentHost = this.participants().find(
        (entry) => entry.role === "host",
      );
      if (currentHost) {
        currentHost.role = "viewer";
        this.writeParticipant(
          currentHost,
          this.recordCreatedAt(currentHost.id),
        );
        this.broadcastParticipant(EVENTS.PARTICIPANT_UPDATED, currentHost);
      }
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

  public pruneExpired(now: number): void {
    for (const participant of this.participants()) {
      if (
        participant.reconnectDeadline === null ||
        participant.reconnectDeadline > now
      ) {
        continue;
      }
      this.repository.deleteRecord(participant.id);
      if (participant.role === "host") {
        this.onHostRemoved();
        this.promoteHost();
      }
      this.broadcastParticipant(EVENTS.PARTICIPANT_LEFT, participant);
    }

    for (const record of this.repository.listRecords(DEPARTED_RECORD_TYPE)) {
      if (record.createdAt + DEPARTED_RESUME_WINDOW_MS <= now) {
        this.repository.deleteRecord(record.recordId);
      }
    }
  }

  public async scheduleAlarm(): Promise<void> {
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
      Math.min(
        room.expiresAt,
        ...reconnectDeadlines,
        ...departureDeadlines,
        ...this.mediaDeadlines(),
      ),
    );
  }

  public async alarm(): Promise<void> {
    const room = this.repository.readRoom();
    if (!room) return;

    const now = this.clock();
    if (room.expiresAt <= now) {
      this.onRoomExpired();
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
    this.onAlarm();
    await this.scheduleAlarm();
  }

  public async authenticatedParticipant(
    token: string,
    now: number,
  ): Promise<RoomParticipant> {
    const room = this.repository.readRoom();
    if (!room) {
      throw new CustomError(
        404,
        "ROOM_NOT_FOUND",
        "This room link is invalid.",
      );
    }
    if (room.status !== "active" || room.expiresAt <= now) {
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

  public async activateParticipant(
    participant: RoomParticipant,
  ): Promise<void> {
    participant.presence = "active";
    participant.reconnectDeadline = null;
    if (!this.participants().some((entry) => entry.role === "host")) {
      participant.role = "host";
    }
    this.writeParticipant(participant, this.recordCreatedAt(participant.id));
    this.onHostActivated(participant);
    await this.scheduleAlarm();
    this.broadcastParticipant(EVENTS.PARTICIPANT_UPDATED, participant);
  }

  public socketParticipant(socket: WebSocket): RoomParticipant | undefined {
    const participantId = readSocketParticipantId(socket);
    return this.participants().find((entry) => entry.id === participantId);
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
}
