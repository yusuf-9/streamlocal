const encoder = new TextEncoder();

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

async function sha256(value: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

async function hmac(key: ArrayBuffer | Uint8Array, value: string): Promise<ArrayBuffer> {
  const raw = key instanceof Uint8Array ? Uint8Array.from(key).buffer as ArrayBuffer : key;
  const cryptoKey = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(value));
}

function awsEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
}

export interface R2SignerCredentials {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

export async function createR2SignedUrl(
  credentials: R2SignerCredentials,
  method: "GET" | "PUT",
  key: string,
  contentType = "",
  expiresSeconds = 90,
): Promise<string> {
  if (!credentials.accountId || !credentials.accessKeyId || !credentials.secretAccessKey || !credentials.bucket) {
    throw new Error("R2 signing credentials are not configured.");
  }
  const endpoint = new URL(`https://${credentials.accountId}.r2.cloudflarestorage.com`);
  const timestamp = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = timestamp.slice(0, 8);
  const scope = `${date}/auto/s3/aws4_request`;
  const path = `/${awsEncode(credentials.bucket)}/${key.split("/").map(awsEncode).join("/")}`;
  const signedHeaders = contentType ? "content-type;host" : "host";
  const query: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${credentials.accessKeyId}/${scope}`,
    "X-Amz-Date": timestamp,
    "X-Amz-Expires": String(expiresSeconds),
    "X-Amz-SignedHeaders": signedHeaders,
  };
  const canonicalQuery = Object.entries(query)
    .map(([name, value]) => [awsEncode(name), awsEncode(value)] as const)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([name, value]) => `${name}=${value}`)
    .join("&");
  const canonicalHeaders = contentType ? `content-type:${contentType}\nhost:${endpoint.host}\n` : `host:${endpoint.host}\n`;
  const canonicalRequest = [method, path, canonicalQuery, canonicalHeaders, signedHeaders, "UNSIGNED-PAYLOAD"].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", timestamp, scope, await sha256(canonicalRequest)].join("\n");
  const dateKey = await hmac(encoder.encode(`AWS4${credentials.secretAccessKey}`), date);
  const regionKey = await hmac(dateKey, "auto");
  const serviceKey = await hmac(regionKey, "s3");
  const signingKey = await hmac(serviceKey, "aws4_request");
  query["X-Amz-Signature"] = hex(await hmac(signingKey, stringToSign));
  const signed = new URL(path, endpoint);
  for (const [name, value] of Object.entries(query)) signed.searchParams.set(name, value);
  return signed.toString();
}
