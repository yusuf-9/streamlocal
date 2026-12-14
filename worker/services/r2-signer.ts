const encoder = new TextEncoder();

export interface SignerInput {
  accountId: string;
  bucketName: string;
  accessKeyId: string;
  secretAccessKey: string;
  method: "GET" | "PUT";
  key: string;
  contentType?: string;
  ifMatch?: string;
  expiresSeconds: number;
  now: Date;
}

/** R2 S3 SigV4 URL. The query string is a bearer credential and must not be logged. */
export async function signedR2Url(input: SignerInput): Promise<string> {
  const endpoint = new URL(
    `https://${input.accountId}.r2.cloudflarestorage.com`,
  );
  const timestamp = input.now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = timestamp.slice(0, 8);
  const scope = `${date}/auto/s3/aws4_request`;
  const contentType = input.contentType ?? "";
  const headers = [
    ...(contentType ? [["content-type", contentType]] : []),
    ["host", endpoint.host],
    ...(input.ifMatch ? [["if-match", input.ifMatch]] : []),
  ];
  const signedHeaders = headers.map(([key]) => key).join(";");
  const path = `/${encodePath(input.bucketName)}/${input.key.split("/").map(encodePath).join("/")}`;
  const query: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${input.accessKeyId}/${scope}`,
    "X-Amz-Date": timestamp,
    "X-Amz-Expires": String(input.expiresSeconds),
    "X-Amz-SignedHeaders": signedHeaders,
  };
  const canonicalQuery = Object.entries(query)
    .map(([name, value]) => [encodePath(name), encodePath(value)] as const)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([name, value]) => `${name}=${value}`)
    .join("&");
  const canonicalRequest = [
    input.method,
    path,
    canonicalQuery,
    headers.map(([key, value]) => key + ":" + value + "\n").join(""),
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    timestamp,
    scope,
    await sha256(canonicalRequest),
  ].join("\n");
  const dateKey = await hmac(
    encoder.encode(`AWS4${input.secretAccessKey}`),
    date,
  );
  const regionKey = await hmac(dateKey, "auto");
  const serviceKey = await hmac(regionKey, "s3");
  const signingKey = await hmac(serviceKey, "aws4_request");
  query["X-Amz-Signature"] = hex(await hmac(signingKey, stringToSign));
  const url = new URL(path, endpoint);
  for (const [name, value] of Object.entries(query)) {
    url.searchParams.set(name, value);
  }
  return url.toString();
}

function encodePath(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256(value: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

async function hmac(
  key: ArrayBuffer | Uint8Array,
  value: string,
): Promise<ArrayBuffer> {
  const rawKey: ArrayBuffer =
    key instanceof Uint8Array ? Uint8Array.from(key).buffer : key;
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    rawKey,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(value));
}
