import { EVENTS } from "../../../src/shared/ws";
import type { RoomSnapshot } from "../../../src/shared/rest";
import type Config from "../config";
import type SessionService from "../auth";
import CustomError from "../../utility-types/error";
import type RoomRepository from "./repository";
import type ParticipantDirectory from "./directory";
import { normalizeName, uniqueName } from "./utils";
import type { RoomParticipant } from "./records";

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

/** Room creation, joining, session restore, and explicit leave. */
export default class RoomMembership {
  constructor(
    private readonly config: Config,
    private readonly repository: RoomRepository,
    private readonly sessions: SessionService,
    private readonly directory: ParticipantDirectory,
  ) {}

  public async initializeDevelopmentRoom(roomId: string): Promise<void> {
    const now = this.directory.clock();
    const expiresAt = now + this.config.app.roomTtlSeconds * 1000;
    this.repository.initializeRoom(roomId, now, expiresAt);
    await this.directory.ctx.storage.setAlarm(expiresAt);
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
      microphoneMuted: false,
      isSpeaking: false,
    };
    const expiresAt = now + this.config.app.roomTtlSeconds * 1000;

    this.repository.initializeRoom(roomId, now, expiresAt);
    this.directory.writeParticipant(participant, now);
    await this.directory.ctx.storage.setAlarm(expiresAt);
    return {
      snapshot: this.directory.snapshot(participant.id),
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

    this.directory.pruneExpired(now);
    const participants = this.directory.activeParticipants(now);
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

    this.directory.pruneExpired(now);
    const participants = this.directory.participants();

    if (
      this.directory.activeParticipants(now).length >=
      this.config.app.maxParticipants
    ) {
      throw new CustomError(
        409,
        "ROOM_FULL",
        `This room has reached its ${this.config.app.maxParticipants} participant limit.`,
      );
    }

    const name = uniqueName(normalizeName(displayName), [
      ...participants.map((participant) => participant.displayName),
      ...this.directory.departedDisplayNames(),
    ]);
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
      microphoneMuted: microphoneAvailable === false,
      isSpeaking: false,
    };

    this.directory.writeParticipant(participant, now);
    this.directory.broadcastParticipant(EVENTS.PARTICIPANT_JOINED, participant);
    return {
      snapshot: this.directory.snapshot(participant.id),
      token: await this.issueToken(participant.id, room.expiresAt, now),
    };
  }

  public async restore(token: string, now: number): Promise<RoomSnapshot> {
    const participant = await this.directory.authenticatedParticipant(
      token,
      now,
    );
    await this.directory.activateParticipant(participant);
    return this.directory.snapshot(participant.id);
  }

  public async renew(token: string, now: number): Promise<RoomAccess> {
    const participant = await this.directory.authenticatedParticipant(
      token,
      now,
    );
    await this.directory.activateParticipant(participant);
    const room = this.repository.readRoom();
    if (!room) {
      throw new CustomError(404, "ROOM_NOT_FOUND", "Room not found.");
    }
    return {
      snapshot: this.directory.snapshot(participant.id),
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

    const participant = this.directory
      .participants()
      .find((entry) => entry.id === participantId);
    if (!participant) return;
    this.directory.departParticipant(participant, now);
    await this.directory.scheduleAlarm();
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
}
