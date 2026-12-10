import type { HttpClient } from "@/common/services/axios";
import {
  createRoomResponseSchema,
  joinRoomResponseSchema,
  publicConfigSchema,
  roomStatusSchema,
  type CreateRoomResponse,
  type JoinRoomResponse,
  type PublicConfig,
  type RoomStatus,
} from "@/shared/rest";

/**
 * Room REST API. Every response is validated with the shared contract before
 * it reaches a store or component.
 */
export default class RoomsApi {
  constructor(private readonly http: HttpClient) {}

  public async getPublicConfig(): Promise<PublicConfig> {
    return publicConfigSchema.parse(await this.http.get("/api/config/public"));
  }

  public async getRoomStatus(roomId: string): Promise<RoomStatus> {
    return roomStatusSchema.parse(await this.http.get(`/api/rooms/${roomId}`));
  }

  public async createRoom(
    displayName: string,
    turnstileToken: string,
  ): Promise<CreateRoomResponse> {
    return createRoomResponseSchema.parse(
      await this.http.post("/api/rooms", {
        version: 1,
        displayName,
        turnstileToken,
      }),
    );
  }

  public async joinRoom(
    roomId: string,
    displayName: string,
    microphoneAvailable: boolean,
  ): Promise<JoinRoomResponse> {
    return joinRoomResponseSchema.parse(
      await this.http.post(`/api/rooms/${roomId}/join`, {
        version: 1,
        displayName,
        microphoneAvailable,
      }),
    );
  }

  public async renewRoomSession(roomId: string): Promise<JoinRoomResponse> {
    return joinRoomResponseSchema.parse(
      await this.http.post(`/api/rooms/${roomId}/session/renew`),
    );
  }

  public async leaveRoom(roomId: string): Promise<void> {
    await this.http.post(`/api/rooms/${roomId}/leave`);
  }
}
