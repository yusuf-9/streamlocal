interface Env {
  FILES: R2Bucket;
  ASSETS: Fetcher;
  R2_ACCOUNT_ID: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  R2_BUCKET_NAME: string;
  MEDIA_TOKEN_SECRET: string;
}

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

const FILE_RE = /^(init\.mp4|seg_\d{3,}\.m4s|captions\.vtt)$/;
const encoder = new TextEncoder();
const MEDIA_TOKEN_TTL = 24 * 60 * 60;

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256(value: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

async function hmac(key: ArrayBuffer | Uint8Array, value: string): Promise<ArrayBuffer> {
  const rawKey: ArrayBuffer = key instanceof Uint8Array ? Uint8Array.from(key).buffer as ArrayBuffer : key;
  const cryptoKey = await crypto.subtle.importKey("raw", rawKey, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(value));
}

function awsEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

async function signedUrl(env: Env, method: "GET" | "PUT", key: string, contentType = "", expiresSeconds = 3600): Promise<string> {
  const endpoint = new URL(`https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`);
  const now = new Date();
  const timestamp = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = timestamp.slice(0, 8);
  const scope = `${date}/auto/s3/aws4_request`;
  const path = `/${awsEncode(env.R2_BUCKET_NAME)}/${key.split("/").map(awsEncode).join("/")}`;
  const query: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${env.R2_ACCESS_KEY_ID}/${scope}`,
    "X-Amz-Date": timestamp,
    "X-Amz-Expires": String(expiresSeconds),
    "X-Amz-SignedHeaders": contentType ? "content-type;host" : "host",
  };
  const canonicalQuery = Object.entries(query)
    .map(([name, value]) => [awsEncode(name), awsEncode(value)] as const)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([name, value]) => `${name}=${value}`)
    .join("&");
  const canonicalRequest = [
    method, path, canonicalQuery,
    contentType ? `content-type:${contentType}\nhost:${endpoint.host}\n` : `host:${endpoint.host}\n`,
    contentType ? "content-type;host" : "host", "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", timestamp, scope, await sha256(canonicalRequest)].join("\n");
  const dateKey = await hmac(encoder.encode(`AWS4${env.R2_SECRET_ACCESS_KEY}`), date);
  const regionKey = await hmac(dateKey, "auto");
  const serviceKey = await hmac(regionKey, "s3");
  const signingKey = await hmac(serviceKey, "aws4_request");
  query["X-Amz-Signature"] = hex(await hmac(signingKey, stringToSign));
  const url = new URL(path, endpoint);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  return url.toString();
}

async function mediaCookie(env: Env, videoId: string, expires: number): Promise<string> {
  const payload = `${videoId}.${expires}`;
  const signature = hex(await hmac(encoder.encode(env.MEDIA_TOKEN_SECRET), payload));
  return `${payload}.${signature}`;
}

async function hasMediaAccess(request: Request, env: Env, videoId: string): Promise<boolean> {
  const cookie = request.headers.get("cookie") ?? "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)media_${videoId}=([^;]+)`));
  if (!match) return false;
  const [id, expiresText, signature] = match[1].split(".");
  const expires = Number(expiresText);
  if (id !== videoId || !Number.isInteger(expires) || expires < Math.floor(Date.now() / 1000)) return false;
  const expected = await mediaCookie(env, videoId, expires);
  return match[1] === expected;
}

function stableMediaUrl(videoId: string, name: string): string {
  return `/api/videos/${videoId}/media/${encodeURIComponent(name)}`;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    if (url.pathname === "/api/health" && request.method === "GET") {
      return json({ ok: true, service: "cloudflare-starter" });
    }

    const mediaMatch = url.pathname.match(/^\/api\/videos\/([a-f0-9]{32})\/(media|playlist)\/([^/]+)$/);
    if (mediaMatch && request.method === "GET") {
      const [, videoId, kind, encodedName] = mediaMatch;
      if (!await hasMediaAccess(request, env, videoId)) return json({ error: "Media access denied." }, 403);
      let name: string;
      try { name = decodeURIComponent(encodedName); } catch { return json({ error: "Invalid object name." }, 400); }
      const allowed = kind === "media" ? FILE_RE.test(name) : ["live.m3u8", "playlist.m3u8"].includes(name);
      if (!allowed) return json({ error: "Invalid object name." }, 404);
      if (kind === "playlist") {
        const object = await env.FILES.get(`videos/${videoId}/${name}`);
        if (!object) return json({ error: "Playlist not found." }, 404);
        const headers = new Headers({
          "Content-Type": "application/vnd.apple.mpegurl",
          "Cache-Control": "private, no-store",
          "Access-Control-Allow-Origin": url.origin,
          "Vary": "Cookie",
        });
        return new Response(object.body, { headers });
      }
      const key = `videos/${videoId}/${name}`;
      const destination = await signedUrl(env, "GET", key, "", 90);
      return new Response(null, {
        status: 307,
        headers: {
          Location: destination,
          "Cache-Control": "private, no-store",
          "Access-Control-Allow-Origin": url.origin,
          "Access-Control-Allow-Credentials": "true",
          Vary: "Cookie",
        },
      });
    }

    if (url.pathname === "/api/videos" && request.method === "POST") {
      let body: { files?: unknown };
      try {
        body = await request.json() as { files?: unknown };
      } catch {
        return json({ error: "Expected a JSON request body." }, 400);
      }
      if (!Array.isArray(body.files) || body.files.length < 2 || body.files.length > 5001) {
        return json({ error: "Expected init.mp4, at least one segment, and optionally captions.vtt, with no more than 4,999 segments." }, 400);
      }

      const seen = new Set<string>();
      const files: Array<{ name: string; duration: number; contentType: string }> = [];
      for (const item of body.files) {
        if (!item || typeof item !== "object") return json({ error: "Invalid file entry." }, 400);
        const { name, duration } = item as { name?: unknown; duration?: unknown };
        if (typeof name !== "string" || !FILE_RE.test(name) || seen.has(name)) {
          return json({ error: "Invalid or duplicate file name." }, 400);
        }
        const isInit = name === "init.mp4";
        const isSubtitle = name === "captions.vtt";
        if (isInit || isSubtitle ? duration !== 0 : typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0) {
          return json({ error: `Invalid duration for ${name}.` }, 400);
        }
        seen.add(name);
        const contentType = name === "init.mp4" ? "video/mp4" : name === "captions.vtt" ? "text/vtt" : "video/iso.segment";
        files.push({ name, duration: duration as number, contentType });
      }
      if (!seen.has("init.mp4")) return json({ error: "init.mp4 is required." }, 400);

      const id = crypto.randomUUID().replace(/-/g, "");
      try {
        if (!env.MEDIA_TOKEN_SECRET) return json({ error: "Set MEDIA_TOKEN_SECRET before creating a video." }, 503);
        const signedFiles = await Promise.all(files.map(async (file) => {
          const key = `videos/${id}/${file.name}`;
          return {
            name: file.name,
            duration: file.duration,
            contentType: file.contentType,
            uploadUrl: await signedUrl(env, "PUT", key, file.contentType),
            playbackUrl: stableMediaUrl(id, file.name),
          };
        }));
        const expires = Math.floor(Date.now() / 1000) + MEDIA_TOKEN_TTL;
        const token = await mediaCookie(env, id, expires);
        const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
        return new Response(JSON.stringify({
          id,
          files: signedFiles,
          livePlaylistUrl: `/api/videos/${id}/playlist/live.m3u8`,
        }), { headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "Set-Cookie": `media_${id}=${token}; HttpOnly; SameSite=Lax; Path=/api/videos/${id}/; Max-Age=${MEDIA_TOKEN_TTL}${secure}`,
        } });
      } catch (error) {
        console.error("Could not sign R2 upload URLs", error);
        return json({ error: "Could not create upload URLs." }, 500);
      }
    }

    const progressMatch = url.pathname.match(/^\/api\/videos\/([a-f0-9]{32})\/progress$/);
    if (progressMatch && request.method === "POST") {
      if (!await hasMediaAccess(request, env, progressMatch[1])) return json({ error: "Media access denied." }, 403);
      let playlistText: string;
      try {
        playlistText = await request.text();
      } catch {
        return json({ error: "Could not read playlist body." }, 400);
      }
      if (
        playlistText.length > 2 * 1024 * 1024 ||
        !playlistText.startsWith("#EXTM3U\n") ||
        playlistText.includes("#EXT-X-ENDLIST") ||
        !playlistText.includes("#EXT-X-MAP:") ||
        !playlistText.includes("#EXTINF:")
      ) {
        return json({ error: "Expected an in-progress HLS playlist with uploaded segments and no end marker." }, 400);
      }
      const livePlaylistKey = `videos/${progressMatch[1]}/live.m3u8`;
      try {
        await env.FILES.put(livePlaylistKey, playlistText, {
          httpMetadata: {
            contentType: "application/vnd.apple.mpegurl",
            cacheControl: "no-cache, no-store, must-revalidate",
          },
        });
        return json({ ok: true, playlistUrl: `/api/videos/${progressMatch[1]}/playlist/live.m3u8` });
      } catch (error) {
        console.error("Could not save in-progress video playlist", error);
        return json({ error: "Could not update in-progress video playlist." }, 500);
      }
    }

    if (url.pathname === "/api/videos" && request.method === "GET") {
      const cursor = url.searchParams.get("cursor") ?? undefined;
      try {
        const result = await env.FILES.list({ prefix: "videos/", delimiter: "/", limit: 500, cursor });
        const videos = await Promise.all((result.delimitedPrefixes ?? []).map(async (prefix) => {
          const match = prefix.match(/^videos\/([a-f0-9]{32})\/$/);
          if (!match) return null;
          const playlistKey = `${prefix}playlist.m3u8`;
          const playlist = await env.FILES.head(playlistKey);
          if (!playlist) return null;
          const subtitles = await env.FILES.head(`${prefix}captions.vtt`);
          return {
            id: match[1],
            playlistUrl: `/api/videos/${match[1]}/playlist/playlist.m3u8`,
            hasSubtitles: Boolean(subtitles),
            uploadedAt: playlist.uploaded.toISOString(),
          };
        }));
        return json({
          videos: videos.filter((video) => video !== null),
          cursor: result.truncated ? result.cursor : null,
        });
      } catch (error) {
        console.error("Could not list saved video playlists", error);
        return json({ error: "Could not list saved videos." }, 500);
      }
    }

    const completeMatch = url.pathname.match(/^\/api\/videos\/([a-f0-9]{32})\/complete$/);
    if (completeMatch && request.method === "POST") {
      if (!await hasMediaAccess(request, env, completeMatch[1])) return json({ error: "Media access denied." }, 403);
      let playlistText: string;
      try {
        playlistText = await request.text();
      } catch {
        return json({ error: "Could not read playlist body." }, 400);
      }
      if (!playlistText.startsWith("#EXTM3U\n") || !playlistText.includes("#EXT-X-ENDLIST")) {
        return json({ error: "Expected a completed HLS playlist." }, 400);
      }
      const playlistKey = `videos/${completeMatch[1]}/playlist.m3u8`;
      try {
        await env.FILES.put(playlistKey, playlistText, {
          httpMetadata: {
            contentType: "application/vnd.apple.mpegurl",
            cacheControl: "no-cache, no-store, must-revalidate",
          },
        });
        await env.FILES.put(`videos/${completeMatch[1]}/live.m3u8`, playlistText, {
          httpMetadata: {
            contentType: "application/vnd.apple.mpegurl",
            cacheControl: "no-cache, no-store, must-revalidate",
          },
        });
        return json({ ok: true, playlistUrl: `/api/videos/${completeMatch[1]}/playlist/playlist.m3u8` });
      } catch (error) {
        console.error("Could not save completed video playlist", error);
        return json({ error: "Could not save video playlist." }, 500);
      }
    }

    if (url.pathname === "/api/files" && request.method === "GET") {
      const result = await env.FILES.list({ limit: 100 });
      return json({ files: result.objects.map((object) => ({
        key: object.key,
        name: object.customMetadata?.originalName ?? object.key,
        size: object.size,
        uploadedAt: object.uploaded.toISOString(),
      })) });
    }

    if (url.pathname === "/api/files" && request.method === "POST") {
      const contentLength = Number(request.headers.get("content-length") ?? 0);
      if (contentLength > 10 * 1024 * 1024) return json({ error: "Files must be 10 MB or smaller." }, 413);
      if (!request.body) return json({ error: "Upload body is empty." }, 400);
      const name = decodeURIComponent(request.headers.get("x-file-name") ?? "upload.bin").slice(0, 200);
      const safeName = name.replace(/[\\/\0]/g, "_");
      const key = `${crypto.randomUUID()}-${safeName}`;
      const object = await env.FILES.put(key, request.body, {
        httpMetadata: { contentType: request.headers.get("content-type") ?? "application/octet-stream" },
        customMetadata: { originalName: safeName },
      });
      return json({ key, size: object?.size ?? 0 }, 201);
    }

    if (url.pathname.startsWith("/api/files/") && request.method === "GET") {
      const key = decodeURIComponent(url.pathname.slice("/api/files/".length));
      const object = await env.FILES.get(key);
      if (!object) return json({ error: "File not found." }, 404);
      const headers = new Headers();
      object.writeHttpMetadata(headers);
      headers.set("etag", object.httpEtag);
      headers.set("cache-control", "private, no-store");
      headers.set("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(object.customMetadata?.originalName ?? "download")}`);
      return new Response(object.body, { headers });
    }

    return json({ error: "Not found." }, 404);
  },
} satisfies ExportedHandler<Env>;
