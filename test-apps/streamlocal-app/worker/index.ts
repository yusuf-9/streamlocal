import { Room } from "./rooms/Room";
import {
  CreateRoomRequestSchema,
  CreateRoomResponseSchema,
  ChatHistoryResponseSchema,
  JoinRoomResponseSchema,
  JoinRoomRequestSchema,
  RoomIdSchema,
  RoomSnapshotSchema,
  SignedUploadUrlsResponseSchema,
  StartVideoRequestSchema,
  StartVideoResponseSchema,
  TurnCredentialsResponseSchema,
  UploadUrlRequestSchema,
} from "../shared/contracts";
import { HttpError, errorResponse, readJson } from "./domain/errors";
import { createR2SignedUrl } from "./storage/signer";

interface Env {
  ASSETS: Fetcher;
  ROOMS: DurableObjectNamespace<Room>;
  MEDIA: R2Bucket;
  R2_ACCOUNT_ID: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  R2_BUCKET_NAME: string;
  MEDIA_SESSION_SECRET: string;
  TURNSTILE_SECRET_KEY: string;
  REALTIME_SFU_APP_ID: string;
  REALTIME_SFU_APP_SECRET: string;
  REALTIME_TURN_KEY_ID: string;
  REALTIME_TURN_KEY_SECRET: string;
  MAX_ROOM_PARTICIPANTS: string;
  MAX_FILE_BYTES: string;
  ROOM_TTL_SECONDS: string;
  SIGNED_MEDIA_URL_TTL_SECONDS: string;
  ENVIRONMENT?: string;
}

export { Room };

const json = (value: unknown, status = 200, headers: HeadersInit = {}) => Response.json(value, {
  status,
  headers: { "Cache-Control": "no-store", ...headers },
});

function roomIdFrom(value: string): string {
  const result = RoomIdSchema.safeParse(value);
  if (!result.success) throw new HttpError(400, "INVALID_ROOM_ID", "Room link is invalid.");
  return result.data;
}

function stubFor(env: Env, id: string): DurableObjectStub<Room> {
  return env.ROOMS.getByName(id);
}

function internalRequest(path: string, method: string, body?: unknown, headers?: HeadersInit): Request {
  return new Request(`https://room.internal${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function cookieHeader(request: Request): HeadersInit {
  const cookie = request.headers.get("cookie");
  return cookie ? { cookie } : {};
}

function sessionCookie(roomId: string, participantId: string, token: string, maxAge: number, secure: boolean): string {
  return `room_${roomId}=${encodeURIComponent(`${participantId}.${token}`)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

async function verifyTurnstile(token: string | undefined, request: Request, env: Env): Promise<void> {
  if (!env.TURNSTILE_SECRET_KEY) {
    if (env.ENVIRONMENT === "production") throw new HttpError(503, "BOT_CHECK_UNAVAILABLE", "Bot protection is not configured.", true);
    return;
  }
  if (!token) throw new HttpError(400, "BOT_CHECK_REQUIRED", "Complete the bot check and try again.");
  const form = new FormData();
  form.set("secret", env.TURNSTILE_SECRET_KEY);
  form.set("response", token);
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip) form.set("remoteip", ip);
  const result = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  if (!result.ok) throw new HttpError(503, "BOT_CHECK_UNAVAILABLE", "Bot protection could not be checked. Please retry.", true);
  const payload = await result.json() as { success?: boolean };
  if (!payload.success) throw new HttpError(403, "BOT_CHECK_FAILED", "Bot check failed. Please retry.");
}

async function assertSession(stub: DurableObjectStub<Room>, request: Request): Promise<Response> {
  const result = await stub.fetch(internalRequest("/authorize", "GET", undefined, cookieHeader(request)));
  if (!result.ok) throw await responseAsError(result);
  return result;
}

async function responseAsError(response: Response): Promise<HttpError> {
  const payload = await response.json().catch(() => null) as { error?: { code?: string; message?: string; retryable?: boolean } } | null;
  return new HttpError(response.status, payload?.error?.code ?? "ROOM_ERROR", payload?.error?.message ?? "Room request failed.", payload?.error?.retryable ?? false);
}

function r2Credentials(env: Env) {
  return { accountId: env.R2_ACCOUNT_ID, accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY, bucket: env.R2_BUCKET_NAME };
}

function objectContentType(name: string): string {
  if (name === "init.mp4") return "video/mp4";
  if (name === "captions.vtt") return "text/vtt";
  return "video/iso.segment";
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (url.pathname === "/api/health") return json({ ok: true, service: "streamlocal-app" });

      if (url.pathname === "/api/rooms" && request.method === "POST") {
        const body = await readJson(request, CreateRoomRequestSchema);
        await verifyTurnstile(body.turnstileToken, request, env);
        const id = crypto.randomUUID();
        const stub = stubFor(env, id);
        const created = await stub.fetch(internalRequest("/initialize", "POST", { id, name: body.name }));
        if (!created.ok) throw await responseAsError(created);
        const result = await created.json() as { participantId: string; sessionToken: string; snapshot: unknown };
        const secure = url.protocol === "https:";
        const response = CreateRoomResponseSchema.parse({ roomId: id, participantId: result.participantId, roomUrl: `${url.origin}/?room=${id}`, snapshot: result.snapshot });
        return json(response, 201, {
          "Set-Cookie": sessionCookie(id, result.participantId, result.sessionToken, Number(env.ROOM_TTL_SECONDS || 86400), secure),
        });
      }

      const roomMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)(?:\/(.*))?$/);
      if (roomMatch) {
        const id = roomIdFrom(roomMatch[1]);
        const tail = roomMatch[2] ?? "";
        const stub = stubFor(env, id);
        if (!tail && request.method === "GET") {
          const response = await stub.fetch(internalRequest("/snapshot", "GET"));
          if (!response.ok) throw await responseAsError(response);
          return json(RoomSnapshotSchema.parse(await response.json()));
        }
        if (tail === "join" && request.method === "POST") {
          const body = await readJson(request, JoinRoomRequestSchema);
          await verifyTurnstile(body.turnstileToken, request, env);
          const joined = await stub.fetch(internalRequest("/join", "POST", { name: body.name }));
          if (!joined.ok) throw await responseAsError(joined);
          const result = await joined.json() as { participantId: string; sessionToken: string; snapshot: unknown };
          const response = JoinRoomResponseSchema.parse({ participantId: result.participantId, snapshot: result.snapshot });
          return json(response, 201, {
            "Set-Cookie": sessionCookie(id, result.participantId, result.sessionToken, Number(env.ROOM_TTL_SECONDS || 86400), url.protocol === "https:"),
          });
        }
        if (tail === "session" && request.method === "GET") {
          const response = await stub.fetch(internalRequest("/session", "GET", undefined, cookieHeader(request)));
          if (!response.ok) throw await responseAsError(response);
          return response;
        }
        if (tail === "chat" && request.method === "GET") {
          const cursor = new URL(request.url).searchParams.get("cursor") ?? "0";
          const response = await stub.fetch(internalRequest(`/chat?cursor=${encodeURIComponent(cursor)}`, "GET", undefined, cookieHeader(request)));
          if (!response.ok) throw await responseAsError(response);
          return json(ChatHistoryResponseSchema.parse(await response.json()));
        }
        if (tail === "socket") return stub.fetch(new Request(`https://room.internal/socket`, request));
        if (tail === "leave" && request.method === "POST") {
          const response = await stub.fetch(internalRequest("/leave", "POST", {}, cookieHeader(request)));
          if (!response.ok) throw await responseAsError(response);
          return response;
        }
        if (tail === "turn-credentials" && request.method === "GET") {
          await assertSession(stub, request);
          if (!env.REALTIME_TURN_KEY_ID || !env.REALTIME_TURN_KEY_SECRET) throw new HttpError(503, "VOICE_NOT_CONFIGURED", "Voice calling is not configured.", true);
          const response = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.REALTIME_TURN_KEY_ID)}/credentials/generate-ice-servers`, {
            method: "POST",
            headers: { Authorization: `Bearer ${env.REALTIME_TURN_KEY_SECRET}`, "Content-Type": "application/json" },
            body: JSON.stringify({ ttl: 3600 }),
          });
          if (!response.ok) throw new HttpError(502, "TURN_CREDENTIALS_FAILED", "Could not create voice connection credentials.", true);
          const credentials = TurnCredentialsResponseSchema.parse(await response.json());
          return json(credentials);
        }
        if (tail === "videos" && request.method === "POST") {
          const body = await readJson(request, StartVideoRequestSchema);
          const maxFileBytes = Number(env.MAX_FILE_BYTES || 2147483648);
          if (body.size > maxFileBytes) throw new HttpError(413, "FILE_TOO_LARGE", `File exceeds the ${Math.round(maxFileBytes / 1024 / 1024 / 1024)} GiB limit.`);
          const auth = await stub.fetch(internalRequest("/authorize-host", "GET", undefined, cookieHeader(request)));
          if (!auth.ok) throw await responseAsError(auth);
          if (body.files[0]?.name !== "init.mp4" || !body.files.some((file) => file.name.startsWith("seg_"))) throw new HttpError(400, "INVALID_VIDEO_MANIFEST", "Video manifest must include init.mp4 and media segments.");
          const videoId = crypto.randomUUID();
          const video = {
            id: videoId,
            title: body.title,
            state: "processing" as const,
            duration: body.duration,
            uploadedThrough: 0,
            hasSubtitles: body.hasSubtitles,
            livePlaylistUrl: `/playlists/${id}/${videoId}/live.m3u8`,
            manifest: body.files,
          };
          const started = await stub.fetch(internalRequest("/video", "PUT", video, cookieHeader(request)));
          if (!started.ok) throw await responseAsError(started);
          return json(StartVideoResponseSchema.parse({ videoId }), 201);
        }
        const uploadUrlsMatch = tail.match(/^videos\/([0-9a-f-]{36})\/upload-urls$/);
        if (uploadUrlsMatch && request.method === "POST") {
          const body = await readJson(request, UploadUrlRequestSchema);
          const filesResponse = await stub.fetch(internalRequest("/video/upload-urls", "POST", { videoId: uploadUrlsMatch[1], names: body.names }, cookieHeader(request)));
          if (!filesResponse.ok) throw await responseAsError(filesResponse);
          const result = await filesResponse.json() as { files: Array<{ name: string; duration: number; size?: number }> };
          const signedUrls = await Promise.all(result.files.map(async (file) => ({
            name: file.name,
            contentType: objectContentType(file.name),
            url: await createR2SignedUrl(r2Credentials(env), "PUT", `rooms/${id}/videos/${uploadUrlsMatch[1]}/${file.name}`, objectContentType(file.name), 3600),
          })));
          return json(SignedUploadUrlsResponseSchema.parse({ signedUrls }));
        }
        const progressMatch = tail.match(/^videos\/([0-9a-f-]{36})\/progress$/);
        if (progressMatch && request.method === "POST") {
          const body = await request.json() as { name?: string };
          const response = await stub.fetch(internalRequest("/video/progress", "POST", { videoId: progressMatch[1], name: body.name }, cookieHeader(request)));
          if (!response.ok) throw await responseAsError(response);
          return response;
        }
        const completeMatch = tail.match(/^videos\/([0-9a-f-]{36})\/complete$/);
        if (completeMatch && request.method === "POST") {
          const response = await stub.fetch(internalRequest("/video/complete", "POST", { videoId: completeMatch[1] }, cookieHeader(request)));
          if (!response.ok) throw await responseAsError(response);
          return response;
        }
        return json({ error: { code: "NOT_FOUND", message: "Route not found.", retryable: false } }, 404);
      }

      const mediaMatch = url.pathname.match(/^\/media\/([0-9a-f-]{36})\/([0-9a-f-]{36})\/([^/]+)$/);
      if (mediaMatch && request.method === "GET") {
        const [, roomId, videoId, objectName] = mediaMatch;
        const id = roomIdFrom(roomId);
        const stub = stubFor(env, id);
        const authorized = await stub.fetch(internalRequest(`/authorize-media?name=${encodeURIComponent(objectName)}&videoId=${videoId}`, "GET", undefined, cookieHeader(request)));
        if (!authorized.ok) throw await responseAsError(authorized);
        const location = await createR2SignedUrl(r2Credentials(env), "GET", `rooms/${id}/videos/${videoId}/${objectName}`, "", Number(env.SIGNED_MEDIA_URL_TTL_SECONDS || 90));
        return new Response(null, { status: 307, headers: { Location: location, "Cache-Control": "private, no-store" } });
      }

      const playlistMatch = url.pathname.match(/^\/playlists\/([0-9a-f-]{36})\/([0-9a-f-]{36})\/(live\.m3u8|playlist\.m3u8)$/);
      if (playlistMatch && request.method === "GET") {
        const id = roomIdFrom(playlistMatch[1]);
        const stub = stubFor(env, id);
        const session = await stub.fetch(internalRequest(`/authorize-playlist?videoId=${playlistMatch[2]}`, "GET", undefined, cookieHeader(request)));
        if (!session.ok) throw await responseAsError(session);
        const object = await env.MEDIA.get(`rooms/${id}/videos/${playlistMatch[2]}/${playlistMatch[3]}`);
        if (!object) throw new HttpError(404, "PLAYLIST_NOT_FOUND", "Playlist is not available yet.", true);
        return new Response(object.body, { headers: { "Content-Type": "application/vnd.apple.mpegurl", "Cache-Control": "private, no-store", "Vary": "Cookie" } });
      }

      if (!url.pathname.startsWith("/api/") && !url.pathname.startsWith("/media/") && !url.pathname.startsWith("/playlists/")) return env.ASSETS.fetch(request);
      return json({ error: { code: "NOT_FOUND", message: "Route not found.", retryable: false } }, 404);
    } catch (error) {
      return errorResponse(error);
    }
  },
} satisfies ExportedHandler<Env>;
