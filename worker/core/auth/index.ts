import { SignJWT, errors as jwtErrors, jwtVerify, type JWTPayload } from "jose";

const TOKEN_TYPE = "room-participant";
const TOKEN_ALGORITHM = "HS256";

export interface RoomTokenPayload extends JWTPayload {
  type: typeof TOKEN_TYPE;
  roomId: string;
  participantId: string;
}

export interface RoomTokenSubject {
  roomId: string;
  participantId: string;
}

/**
 * Issues and verifies room-scoped participant JWTs.
 *
 * Tokens are signed with HMAC-SHA256 so the Worker and Durable Object can
 * verify them with Web Crypto only (no Node crypto or session table lookup).
 */
export default class SessionService {
  private readonly key: Uint8Array;

  constructor(secret: string) {
    this.key = new TextEncoder().encode(secret);
  }

  public async createToken(
    subject: RoomTokenSubject,
    expiresAt: number,
    now = Date.now(),
  ): Promise<string> {
    return new SignJWT({
      type: TOKEN_TYPE,
      roomId: subject.roomId,
      participantId: subject.participantId,
    })
      .setProtectedHeader({ alg: TOKEN_ALGORITHM, typ: "JWT" })
      .setSubject(subject.participantId)
      .setIssuedAt(Math.floor(now / 1000))
      .setExpirationTime(Math.floor(expiresAt / 1000))
      .sign(this.key);
  }

  /** Verifies the signature, expiry, token type, and room binding. */
  public async verifyToken(
    token: string,
    roomId: string,
    now = Date.now(),
  ): Promise<RoomTokenPayload> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        algorithms: [TOKEN_ALGORITHM],
        currentDate: new Date(now),
      });
      const participantId =
        typeof payload.participantId === "string"
          ? payload.participantId
          : payload.sub;
      if (
        payload.type !== TOKEN_TYPE ||
        payload.roomId !== roomId ||
        typeof participantId !== "string" ||
        participantId.length === 0
      ) {
        throw new Error("Invalid room token payload.");
      }
      return { ...payload, type: TOKEN_TYPE, roomId, participantId };
    } catch (error) {
      if (error instanceof jwtErrors.JWTExpired) {
        throw new TokenError("SESSION_EXPIRED", "Your room session has ended.");
      }
      throw new TokenError("SESSION_INVALID", "Your room session has ended.");
    }
  }

  /** Reads a bearer token from the Authorization header. */
  public readToken(request: Request): string | null {
    const header = request.headers.get("Authorization");
    if (!header) return null;
    const match = header.match(/^Bearer\s+(.+)$/i);
    return match?.[1]?.trim() || null;
  }

  /**
   * Browsers cannot set headers on a WebSocket handshake, so the client
   * passes the same bearer token in the `access_token` query parameter.
   */
  public readSocketToken(request: Request): string | null {
    const token = new URL(request.url).searchParams.get("access_token");
    return token?.trim() || this.readToken(request);
  }
}

export class TokenError extends Error {
  constructor(
    public readonly code: "SESSION_INVALID" | "SESSION_EXPIRED",
    message: string,
  ) {
    super(message);
    this.name = "TokenError";
  }
}
