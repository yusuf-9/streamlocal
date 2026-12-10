import type { Env } from "../types";

/** Worker-side gateway for Durable Object room instances. */
export default class RoomService {
  constructor(private readonly namespace: Env["ROOMS"]) {}

  public async initializeDevelopmentRoom(roomId: string): Promise<void> {
    await this.namespace.getByName(roomId).initialize(roomId);
  }

  public async upgradeSocket(roomId: string, request: Request): Promise<Response> {
    return this.namespace.getByName(roomId).fetch(request);
  }
}
