import type { HttpClient, HttpHeaders } from "@/common/services/axios";
import SessionStore from "@/common/services/session-store";
import {
  createRoomResponseSchema,
  joinRoomResponseSchema,
  publicConfigSchema,
  roomStatusSchema,
  turnCredentialsResponseSchema,
  audioPublishResponseSchema,
  audioSubscribeResponseSchema,
  chatHistoryResponseSchema,
  createVideoResponseSchema,
  resumeVideoResponseSchema,
  type CreateRoomResponse,
  type CreateVideoRequest,
  type CreateVideoResponse,
  type ResumeVideoResponse,
  type JoinRoomResponse,
  type PublicConfig,
  type RoomStatus,
} from "@/shared/rest";

/**
 * Room REST API. Every response is validated with the shared contract before
 * it reaches a store or component.
 *
 * The participant JWT returned by create/join/renew is kept per tab and sent
 * as a bearer token on every authenticated room request.
 */
export default class RoomsApi {
  constructor(
    private readonly http: HttpClient,
    private readonly sessions: SessionStore = new SessionStore(),
  ) {}

  public async getPublicConfig(): Promise<PublicConfig> {
    return publicConfigSchema.parse(await this.http.get("/api/config/public"));
  }

  public async getRoomStatus(roomId: string): Promise<RoomStatus> {
    return roomStatusSchema.parse(
      await this.http.get(`/api/rooms/${roomId}`, this.authHeaders(roomId)),
    );
  }

  public async createRoom(
    displayName: string,
    turnstileToken: string,
  ): Promise<CreateRoomResponse> {
    const result = createRoomResponseSchema.parse(
      await this.http.post("/api/rooms", {
        version: 1,
        displayName,
        turnstileToken,
      }),
    );
    this.sessions.write(result.roomId, result.token);
    return result;
  }

  public async joinRoom(
    roomId: string,
    displayName: string,
    microphoneAvailable: boolean,
    turnstileToken: string,
  ): Promise<JoinRoomResponse> {
    const result = joinRoomResponseSchema.parse(
      await this.http.post(`/api/rooms/${roomId}/join`, {
        version: 1,
        displayName,
        microphoneAvailable,
        turnstileToken,
      }),
    );
    this.sessions.write(roomId, result.token);
    return result;
  }

  public async renewRoomSession(roomId: string): Promise<JoinRoomResponse> {
    const result = joinRoomResponseSchema.parse(
      await this.http.post(
        `/api/rooms/${roomId}/session/renew`,
        undefined,
        this.authHeaders(roomId),
      ),
    );
    this.sessions.write(roomId, result.token);
    return result;
  }

  public async leaveRoom(roomId: string): Promise<void> {
    await this.http.post(
      `/api/rooms/${roomId}/leave`,
      undefined,
      this.authHeaders(roomId),
    );
    this.sessions.clear(roomId);
  }

  public async getChatHistory(roomId: string, cursor: string | null = null) {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
    return chatHistoryResponseSchema.parse(
      await this.http.get(
        `/api/rooms/${roomId}/chat${query}`,
        this.authHeaders(roomId),
      ),
    );
  }

  public async getTurnCredentials(roomId: string) {
    return turnCredentialsResponseSchema.parse(
      await this.http.post(
        `/api/rooms/${roomId}/audio/turn`,
        undefined,
        this.authHeaders(roomId),
      ),
    );
  }

  public async publishAudio(
    roomId: string,
    mid: string,
    offer: RTCSessionDescriptionInit,
  ) {
    return audioPublishResponseSchema.parse(
      await this.http.post(
        `/api/rooms/${roomId}/audio/publish`,
        {
          version: 1,
          mid,
          sessionDescription: { type: offer.type, sdp: offer.sdp },
        },
        this.authHeaders(roomId),
      ),
    );
  }

  public async subscribeAudio(roomId: string, restart = false) {
    return audioSubscribeResponseSchema.parse(
      await this.http.post(
        `/api/rooms/${roomId}/audio/subscribe`,
        { version: 1, restart },
        this.authHeaders(roomId),
      ),
    );
  }

  public async answerAudio(
    roomId: string,
    sessionId: string,
    answer: RTCSessionDescriptionInit,
  ): Promise<void> {
    await this.http.post(
      `/api/rooms/${roomId}/audio/answer`,
      {
        version: 1,
        sessionId,
        sessionDescription: { type: answer.type, sdp: answer.sdp },
      },
      this.authHeaders(roomId),
    );
  }

  public async createVideo(
    roomId: string,
    body: CreateVideoRequest,
  ): Promise<CreateVideoResponse> {
    return createVideoResponseSchema.parse(
      await this.http.post(
        `/api/rooms/${roomId}/videos`,
        body,
        this.authHeaders(roomId),
      ),
    );
  }

  public async postVideoPlaylist(
    roomId: string,
    videoId: string,
    phase: "progress" | "complete",
    playlist: string,
  ): Promise<void> {
    await this.http.postText(
      `/api/rooms/${roomId}/videos/${videoId}/${phase}`,
      playlist,
      {
        ...this.authHeaders(roomId),
        "Content-Type": "application/vnd.apple.mpegurl",
      },
    );
  }

  public async resumeVideo(
    roomId: string,
    videoId: string,
    fingerprint: string,
  ): Promise<ResumeVideoResponse> {
    return resumeVideoResponseSchema.parse(
      await this.http.post(
        `/api/rooms/${roomId}/videos/${videoId}/resume`,
        { version: 1, fingerprint },
        this.authHeaders(roomId),
      ),
    );
  }

  public async putSignedObject(
    url: string,
    body: Blob,
    contentType: string,
  ): Promise<void> {
    await this.http.put(url, body, { "Content-Type": contentType });
  }

  /** Used by the room socket, which cannot set an Authorization header. */
  public getRoomToken(roomId: string): string | null {
    return this.sessions.read(roomId);
  }

  public clearRoomSession(roomId: string): void {
    this.sessions.clear(roomId);
  }

  private authHeaders(roomId: string): HttpHeaders | undefined {
    const token = this.sessions.read(roomId);
    return token ? { Authorization: `Bearer ${token}` } : undefined;
  }
}
