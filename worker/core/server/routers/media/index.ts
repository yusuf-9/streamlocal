import { roomIdSchema } from "../../../../../src/shared/rest";
import type SessionService from "../../../auth";
import type Config from "../../../config";
import type RoomService from "../../../rooms/service";
import type { PrivateObjectStorage } from "../../../../services/r2-storage";
import CustomError from "../../../../utility-types/error";

const MEDIA_PATTERN = /^\/media\/([a-f0-9-]{36})\/([a-f0-9-]{36})\/([^/]+)$/i;
const PLAYLIST_PATTERN =
  /^\/playlists\/([a-f0-9-]{36})\/([a-f0-9-]{36})\/(live\.m3u8|playlist\.m3u8)$/i;

/**
 * Authorized playlist reads and media redirects.
 * The response body is never the segment bytes.
 */
export default class MediaRouter {
  constructor(
    private readonly config: Config,
    private readonly sessions: SessionService,
    private readonly rooms: RoomService,
    private readonly storage: PrivateObjectStorage,
  ) {}

  public async handle(request: Request, url: URL): Promise<Response | null> {
    const media = url.pathname.match(MEDIA_PATTERN);
    const playlist = url.pathname.match(PLAYLIST_PATTERN);
    const match = media ?? playlist;
    if (!match) return null;
    if (request.method !== "GET") {
      throw new CustomError(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
    }

    const roomId = this.identifier(roomIdSchema, match[1], "INVALID_ROOM_ID");
    const videoId = this.identifier(roomIdSchema, match[2], "INVALID_VIDEO");
    let objectName = playlist ? match[3] : match[3];
    if (!playlist) {
      try {
        objectName = decodeURIComponent(match[3]);
      } catch {
        throw new CustomError(400, "INVALID_MEDIA", "Invalid object name.");
      }
    }
    const token = this.sessions.readSocketToken(request);
    if (!token) {
      throw new CustomError(
        401,
        "SESSION_INVALID",
        "Your room session has ended.",
      );
    }

    const key = await this.rooms.authorizeMedia(
      roomId,
      token,
      videoId,
      objectName,
      Date.now(),
    );
    if (playlist) {
      const object = await this.storage.get(key);
      if (!object) {
        throw new CustomError(404, "MEDIA_NOT_FOUND", "Playlist not found.");
      }
      return new Response(object.body, {
        headers: {
          "Content-Type": "application/vnd.apple.mpegurl",
          "Cache-Control": "private, no-store",
        },
      });
    }

    const destination = await this.storage.signGet(
      key,
      this.config.app.signedMediaUrlTtlSeconds,
    );
    return new Response(null, {
      status: 307,
      headers: {
        Location: destination,
        "Cache-Control": "private, no-store",
      },
    });
  }

  private identifier(
    schema: typeof roomIdSchema,
    value: string,
    code: string,
  ): string {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw new CustomError(400, code, "Media link is invalid.");
    }
    return parsed.data.toLowerCase();
  }
}
