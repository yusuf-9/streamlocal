import type { RoomAccess } from "./membership";
import type {
  CreateVideoRequest,
  RoomSnapshot,
} from "../../../src/shared/rest";
import CustomError from "../../utility-types/error";
import { decodeCodedFailure } from "../../utility-types/coded-error";
import type { Env } from "../../types";
import type { SfuDescription } from "../../services/realtime-sfu";

/** Worker-side gateway for Durable Object room instances. */
export default class RoomService {
  constructor(private readonly namespace: Env["ROOMS"]) {}

  public async initializeDevelopmentRoom(roomId: string): Promise<void> {
    await this.namespace.getByName(roomId).initializeDevelopmentRoom(roomId);
  }

  public async create(
    roomId: string,
    displayName: string,
    now: number,
  ): Promise<RoomAccess> {
    return this.execute(() =>
      this.namespace.getByName(roomId).createRoom(roomId, displayName, now),
    );
  }

  public async status(roomId: string, now: number) {
    return this.execute(() => this.namespace.getByName(roomId).getStatus(now));
  }

  public async join(
    roomId: string,
    displayName: string,
    now: number,
    microphoneAvailable = false,
  ): Promise<RoomAccess> {
    return this.execute(() =>
      this.namespace
        .getByName(roomId)
        .join(displayName, now, microphoneAvailable),
    );
  }

  public async restore(
    roomId: string,
    token: string,
    now: number,
  ): Promise<RoomSnapshot> {
    return this.execute(() =>
      this.namespace.getByName(roomId).restore(token, now),
    );
  }

  public async renew(
    roomId: string,
    token: string,
    now: number,
  ): Promise<RoomAccess> {
    return this.execute(() =>
      this.namespace.getByName(roomId).renew(token, now),
    );
  }

  public async leave(
    roomId: string,
    token: string,
    now: number,
  ): Promise<void> {
    return this.execute(() =>
      this.namespace.getByName(roomId).leave(token, now),
    );
  }

  public async publishAudio(
    roomId: string,
    token: string,
    description: SfuDescription,
    mid: string,
    now: number,
  ) {
    return this.execute(() =>
      this.namespace
        .getByName(roomId)
        .publishAudio(token, description, mid, now),
    );
  }

  public async subscribeAudio(
    roomId: string,
    token: string,
    restart: boolean,
    now: number,
  ) {
    return this.execute(() =>
      this.namespace.getByName(roomId).subscribeAudio(token, restart, now),
    );
  }

  public async answerAudioSubscription(
    roomId: string,
    token: string,
    sessionId: string,
    description: SfuDescription,
    now: number,
  ): Promise<void> {
    return this.execute(() =>
      this.namespace
        .getByName(roomId)
        .answerAudioSubscription(token, sessionId, description, now),
    );
  }

  public async updateMicrophoneMute(
    roomId: string,
    token: string,
    muted: boolean,
    now: number,
  ): Promise<void> {
    return this.execute(() =>
      this.namespace.getByName(roomId).updateMicrophoneMute(token, muted, now),
    );
  }

  public async listAudioPublications(
    roomId: string,
    token: string,
    now: number,
  ) {
    return this.execute(() =>
      this.namespace.getByName(roomId).listAudioPublications(token, now),
    );
  }

  public async chatHistory(
    roomId: string,
    token: string,
    cursor: string | null,
    now: number,
  ) {
    return this.execute(() =>
      this.namespace.getByName(roomId).chatHistory(token, cursor, now),
    );
  }

  public async createVideo(
    roomId: string,
    token: string,
    input: CreateVideoRequest,
    now: number,
  ) {
    return this.execute(() =>
      this.namespace.getByName(roomId).createVideo(token, input, now),
    );
  }

  public async videoProgress(
    roomId: string,
    token: string,
    videoId: string,
    playlist: string,
    now: number,
  ) {
    return this.execute(() =>
      this.namespace
        .getByName(roomId)
        .videoProgress(token, videoId, playlist, now),
    );
  }

  public async completeVideo(
    roomId: string,
    token: string,
    videoId: string,
    playlist: string,
    now: number,
  ) {
    return this.execute(() =>
      this.namespace
        .getByName(roomId)
        .completeVideo(token, videoId, playlist, now),
    );
  }

  public async resumeVideo(
    roomId: string,
    token: string,
    videoId: string,
    fingerprint: string,
    now: number,
  ) {
    return this.execute(() =>
      this.namespace
        .getByName(roomId)
        .resumeVideo(token, videoId, fingerprint, now),
    );
  }

  public async authorizeMedia(
    roomId: string,
    token: string,
    videoId: string,
    objectName: string,
    now: number,
  ) {
    return this.execute(() =>
      this.namespace
        .getByName(roomId)
        .authorizeMedia(token, videoId, objectName, now),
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
      if (error instanceof Error) {
        const decoded = decodeCodedFailure(error.message);
        if (decoded) {
          throw new CustomError(decoded.status, decoded.code, decoded.message);
        }
      }
      throw error;
    }
  }
}
