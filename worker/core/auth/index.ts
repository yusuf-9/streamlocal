import { SignJWT, jwtVerify, errors } from "jose";
import { z } from "zod";
import { uuidSchema } from "../../../src/shared/contracts/domain";
import { jwtSchema } from "../../../src/shared/contracts/http";
import { ROOM_PROTOCOL } from "../../../src/shared/contracts/realtime";
import type { Principal } from "../rooms/authorization";

export const issuer = "streamlocal";
export const audience = "streamlocal-room";
const algorithm = "HS256";

const claimsSchema = z
  .object({
    sub: uuidSchema,
    roomId: uuidSchema,
    iat: z.number().int().nonnegative(),
    exp: z.number().positive(),
    iss: z.literal(issuer),
    aud: z.literal(audience),
  })
  .refine((claims) => claims.exp > claims.iat);

/**
 * Issues room-scoped admission tokens and verifies their cryptographic claims.
 *
 * A verified principal still requires current membership and role checks in
 * the room Durable Object.
 */
export class SessionService {
  private readonly key: Uint8Array;

  constructor(
    secret: string,
    private readonly clock: () => number,
  ) {
    this.key = new TextEncoder().encode(secret);
    if (secret.trim() !== secret || this.key.byteLength < 32) {
      throw new Error("JWT_SECRET must contain at least 32 bytes.");
    }
  }

  /**
   * Encodes the exact room deadline as a NumericDate. Fractional seconds
   * preserve the SQLite expiry timestamp through the last millisecond.
   */
  issue(principal: Principal, expiresAt: number): Promise<string> {
    const claims = claimsSchema.parse({
      sub: principal.participantId,
      roomId: principal.roomId,
      iat: Math.floor(this.clock() / 1000),
      exp: expiresAt / 1000,
      iss: issuer,
      aud: audience,
    });
    return new SignJWT(claims)
      .setProtectedHeader({ alg: algorithm, typ: "JWT" })
      .sign(this.key);
  }

  /**
   * Verifies credentials with jose, then checks the room scope and exact
   * expiry against the injected clock before returning an internal principal.
   */
  async verify(token: string, roomId: string): Promise<Principal | null> {
    try {
      const now = this.clock();
      const { payload } = await jwtVerify(token, this.key, {
        algorithms: [algorithm],
        issuer,
        audience,
        currentDate: new Date(now),
        requiredClaims: ["sub", "roomId", "iat", "exp", "iss", "aud"],
      });
      const claims = claimsSchema.safeParse(payload);
      if (
        !claims.success ||
        claims.data.roomId !== roomId ||
        claims.data.iat > Math.floor(now / 1000) ||
        claims.data.exp <= now / 1000
      )
        return null;
      return { roomId, participantId: claims.data.sub };
    } catch (error: unknown) {
      if (error instanceof errors.JOSEError) return null;
      throw error;
    }
  }
}

export function readBearer(request: Request): string | null {
  const match = /^Bearer[ \t]+([^\s,]+)$/i.exec(
    request.headers.get("Authorization") ?? "",
  );
  const token = jwtSchema.safeParse(match?.[1]);
  return token.success ? token.data : null;
}

export function readSocketOffer(request: Request): string | null {
  if (
    request.headers.get("Upgrade")?.toLowerCase() !== "websocket" ||
    request.headers.get("Origin") !== new URL(request.url).origin
  )
    return null;
  const protocols = request.headers
    .get("Sec-WebSocket-Protocol")
    ?.split(",")
    .map((value) => value.trim());
  if (protocols?.length !== 2 || protocols[0] !== ROOM_PROTOCOL) return null;
  const token = jwtSchema.safeParse(protocols[1]);
  return token.success ? token.data : null;
}
