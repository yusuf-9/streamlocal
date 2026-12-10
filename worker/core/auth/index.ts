const SESSION_TOKEN_BYTES = 32;

/** Hashes the opaque browser token so the room only ever stores a digest. */
export async function hashSession(token: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export function cookieName(roomId: string): string {
  return `sl_${roomId.replaceAll("-", "")}`;
}

function isSecureRequest(
  requestUrl: string,
  environment: "development" | "production",
): boolean {
  return (
    environment === "production" || new URL(requestUrl).protocol === "https:"
  );
}

/** Owns participant session token creation, hashing, and room-scoped cookies. */
export default class SessionService {
  constructor(
    private readonly roomTtlSeconds: number,
    private readonly environment: "development" | "production",
  ) {}

  public createToken(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(SESSION_TOKEN_BYTES));
    return btoa(String.fromCharCode(...bytes))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
  }

  public async hash(token: string): Promise<string> {
    return hashSession(token);
  }

  public readToken(roomId: string, request: Request): string | null {
    const prefix = `${cookieName(roomId)}=`;
    return (
      request.headers
        .get("Cookie")
        ?.split(";")
        .map((entry) => entry.trim())
        .find((entry) => entry.startsWith(prefix))
        ?.slice(prefix.length) ?? null
    );
  }

  public createCookie(
    roomId: string,
    token: string,
    requestUrl: string,
  ): string {
    const secure = isSecureRequest(requestUrl, this.environment);
    return `${cookieName(roomId)}=${token}; Path=/api/rooms/${roomId}; HttpOnly; SameSite=Lax; Max-Age=${this.roomTtlSeconds}${secure ? "; Secure" : ""}`;
  }

  public clearCookie(roomId: string, requestUrl: string): string {
    const secure = isSecureRequest(requestUrl, this.environment);
    return `${cookieName(roomId)}=; Path=/api/rooms/${roomId}; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
  }
}
