interface Env {
  FILES: R2Bucket;
  ASSETS: Fetcher;
  R2_ACCOUNT_ID: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  R2_PUBLIC_BASE_URL: string;
  R2_BUCKET_NAME: string;
}

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

const FILE_RE = /^(init\.mp4|seg_\d{3,}\.m4s)$/;
const encoder = new TextEncoder();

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

async function signedUploadUrl(env: Env, key: string, contentType: string): Promise<string> {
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
    "X-Amz-Expires": "3600",
    "X-Amz-SignedHeaders": "content-type;host",
  };
  const canonicalQuery = Object.entries(query)
    .map(([name, value]) => [awsEncode(name), awsEncode(value)] as const)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([name, value]) => `${name}=${value}`)
    .join("&");
  const canonicalRequest = [
    "PUT", path, canonicalQuery,
    `content-type:${contentType}\nhost:${endpoint.host}\n`,
    "content-type;host", "UNSIGNED-PAYLOAD",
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

function publicObjectUrl(env: Env, key: string): string {
  const base = env.R2_PUBLIC_BASE_URL.replace(/\/+$/, "");
  return `${base}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    if (url.pathname === "/api/health" && request.method === "GET") {
      return json({ ok: true, service: "cloudflare-starter" });
    }

    if (url.pathname === "/api/videos" && request.method === "POST") {
      let body: { files?: unknown };
      try {
        body = await request.json() as { files?: unknown };
      } catch {
        return json({ error: "Expected a JSON request body." }, 400);
      }
      if (!Array.isArray(body.files) || body.files.length < 2 || body.files.length > 5000) {
        return json({ error: "Expected init.mp4 and at least one segment, with no more than 4,999 segments." }, 400);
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
        if (isInit ? duration !== 0 : typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0) {
          return json({ error: `Invalid duration for ${name}.` }, 400);
        }
        seen.add(name);
        files.push({ name, duration: duration as number, contentType: isInit ? "video/mp4" : "video/iso.segment" });
      }
      if (!seen.has("init.mp4")) return json({ error: "init.mp4 is required." }, 400);

      const id = crypto.randomUUID().replace(/-/g, "");
      try {
        const signedFiles = await Promise.all(files.map(async (file) => {
          const key = `videos/${id}/${file.name}`;
          return {
            name: file.name,
            duration: file.duration,
            contentType: file.contentType,
            uploadUrl: await signedUploadUrl(env, key, file.contentType),
            playbackUrl: publicObjectUrl(env, key),
          };
        }));
        return json({ id, files: signedFiles });
      } catch (error) {
        console.error("Could not sign R2 upload URLs", error);
        return json({ error: "Could not create upload URLs." }, 500);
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
