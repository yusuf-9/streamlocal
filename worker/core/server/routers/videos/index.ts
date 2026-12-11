import { z } from "zod";
import {
  createVideoRequestSchema,
  resumeVideoRequestSchema,
  roomIdSchema,
} from "../../../../../src/shared/rest";
import type SessionService from "../../../auth";
import type Config from "../../../config";
import type RoomService from "../../../rooms/service";
import CustomError from "../../../../utility-types/error";
import { jsonResponse, readJsonBody } from "../../../../utils";

const VIDEO_PATTERN =
  /^\/api\/rooms\/([a-f0-9-]{36})\/videos(?:\/([a-f0-9-]{36})\/(progress|complete|resume))?$/i;

const CREATE_BODY_LIMIT = 2_000_000;

/** Host-only video create, playlist progress, completion, and resume. */
export default class VideoRouter {
  constructor(
    private readonly sessions: SessionService,
    private readonly rooms: RoomService,
    private readonly config: Config,
  ) {}

  public async handle(request: Request, url: URL): Promise<Response | null> {
    const match = url.pathname.match(VIDEO_PATTERN);
    if (!match) return null;
    const roomId = this.roomId(match[1]);
    const videoId = match[2]?.toLowerCase();
    const action = match[3]?.toLowerCase();
    if (request.method !== "POST") {
      throw new CustomError(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
    }
    const token = this.token(request);
    const now = Date.now();

    if (!action) {
      const body = createVideoRequestSchema.safeParse(
        await readJsonBody(request, CREATE_BODY_LIMIT),
      );
      if (!body.success) {
        throw new CustomError(400, "INVALID_MEDIA", "Video upload is invalid.");
      }
      if (body.data.inputSizeBytes > this.config.app.maxUploadBytes) {
        throw new CustomError(
          413,
          "FILE_TOO_LARGE",
          "This file is over the upload limit.",
        );
      }
      const created = await this.rooms.createVideo(
        roomId,
        token,
        body.data,
        now,
      );
      return jsonResponse({ version: 1, ...created }, 201);
    }

    if (!videoId || !z.string().uuid().safeParse(videoId).success) {
      throw new CustomError(400, "INVALID_VIDEO", "Video id is invalid.");
    }
    if (action === "resume") {
      const body = resumeVideoRequestSchema.safeParse(
        await readJsonBody(request),
      );
      if (!body.success) {
        throw new CustomError(
          400,
          "INVALID_MEDIA",
          "Resume request is invalid.",
        );
      }
      return jsonResponse({
        version: 1,
        ...(await this.rooms.resumeVideo(
          roomId,
          token,
          videoId,
          body.data.fingerprint,
          now,
        )),
      });
    }

    const playlist = await request.text();
    if (action === "progress") {
      await this.rooms.videoProgress(roomId, token, videoId, playlist, now);
      return jsonResponse({
        ok: true,
        playlistUrl: `/playlists/${roomId}/${videoId}/live.m3u8`,
      });
    }
    await this.rooms.completeVideo(roomId, token, videoId, playlist, now);
    return jsonResponse({
      ok: true,
      playlistUrl: `/playlists/${roomId}/${videoId}/playlist.m3u8`,
    });
  }

  private roomId(value: string): string {
    const parsed = roomIdSchema.safeParse(value);
    if (!parsed.success) {
      throw new CustomError(400, "INVALID_ROOM_ID", "Room link is invalid.");
    }
    return parsed.data.toLowerCase();
  }

  private token(request: Request): string {
    const token = this.sessions.readToken(request);
    if (!token) {
      throw new CustomError(
        401,
        "SESSION_INVALID",
        "Your room session has ended.",
      );
    }
    return token;
  }
}
