import type { RoomSnapshot } from "../../../src/shared/rest";
import CustomError from "../../utility-types/error";
import type { Env } from "../../types";

const remoteErrors: Record<string, [number, string]> = {
  "Room already exists.": [409, "ROOM_EXISTS"],
  "This room link is invalid.": [404, "ROOM_NOT_FOUND"],
  "This room link has expired.": [410, "ROOM_EXPIRED"],
  "Your room session has ended.": [401, "SESSION_INVALID"],
  "Room state is unavailable.": [500, "ROOM_STATE_INVALID"],
};

/** Worker-side gateway for Durable Object room instances. */
export default class RoomService {
  constructor(private readonly namespace: Env["ROOMS"]) {}

  public async initializeDevelopmentRoom(roomId: string): Promise<void> {
    await this.namespace.getByName(roomId).initializeDevelopmentRoom(roomId);
  }

  public async create(
    roomId: string,
    displayName: string,
    sessionHash: string,
    now: number,
  ): Promise<RoomSnapshot> {
    return this.execute(() =>
      this.namespace
        .getByName(roomId)
        .createRoom(roomId, displayName, sessionHash, now),
    );
  }

  public async status(roomId: string, now: number) {
    return this.execute(() => this.namespace.getByName(roomId).getStatus(now));
  }

  public async join(
    roomId: string,
    displayName: string,
    sessionHash: string,
    now: number,
    microphoneAvailable = false,
  ): Promise<RoomSnapshot> {
    return this.execute(() =>
      this.namespace
        .getByName(roomId)
        .join(displayName, sessionHash, now, microphoneAvailable),
    );
  }

  public async restore(
    roomId: string,
    sessionHash: string,
    now: number,
  ): Promise<RoomSnapshot> {
    return this.execute(() =>
      this.namespace.getByName(roomId).restore(sessionHash, now),
    );
  }

  public async leave(roomId: string, sessionHash: string): Promise<void> {
    return this.execute(() =>
      this.namespace.getByName(roomId).leave(sessionHash),
    );
  }

  public async upgradeSocket(
    roomId: string,
    request: Request,
  ): Promise<Response> {
    return this.namespace.getByName(roomId).fetch(request);
  }

  private async execute<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof CustomError) throw error;

      const message = error instanceof Error ? error.message : "";
      const mapped =
        message.startsWith("This room has reached its ") &&
        message.endsWith(" participant limit.")
          ? ([409, "ROOM_FULL"] as [number, string])
          : remoteErrors[message];
      if (mapped) {
        throw new CustomError(mapped[0], mapped[1], message);
      }
      throw error;
    }
  }
}
