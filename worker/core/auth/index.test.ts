import { describe, expect, it } from "vitest";
import SessionService, { TokenError } from "./index";

const secret = "test-secret-that-is-long-enough-for-hs256";
const roomId = "11111111-1111-4111-8111-111111111111";
const participantId = "22222222-2222-4222-8222-222222222222";
const issuedAt = 1_000_000;
const expiresAt = issuedAt + 60_000;

describe("SessionService", () => {
  it("signs and verifies a room-bound participant token", async () => {
    const sessions = new SessionService(secret);
    const token = await sessions.createToken(
      { roomId, participantId },
      expiresAt,
      issuedAt,
    );

    await expect(
      sessions.verifyToken(token, roomId, issuedAt + 1),
    ).resolves.toMatchObject({
      roomId,
      participantId,
      type: "room-participant",
    });

    const encodedPayload = token
      .split(".")[1]
      .replaceAll("-", "+")
      .replaceAll("_", "/");
    const payload = JSON.parse(atob(encodedPayload)) as {
      exp: number;
      roomId: string;
    };
    expect(payload.roomId).toBe(roomId);
    expect(payload.exp).toBe(Math.floor(expiresAt / 1000));
  });

  it("rejects tokens for another room, tampered tokens, and expired tokens", async () => {
    const sessions = new SessionService(secret);
    const token = await sessions.createToken(
      { roomId, participantId },
      expiresAt,
      issuedAt,
    );

    await expect(
      sessions.verifyToken(
        token,
        "33333333-3333-4333-8333-333333333333",
        issuedAt,
      ),
    ).rejects.toBeInstanceOf(TokenError);

    await expect(
      sessions.verifyToken(`${token.slice(0, -1)}x`, roomId, issuedAt),
    ).rejects.toBeInstanceOf(TokenError);

    await expect(
      sessions.verifyToken(token, roomId, expiresAt + 1),
    ).rejects.toMatchObject({ code: "SESSION_EXPIRED" });
  });

  it("reads bearer tokens and websocket access tokens", () => {
    const sessions = new SessionService(secret);
    const request = new Request("http://localhost/api/rooms/room-1", {
      headers: { Authorization: "Bearer token-value" },
    });
    expect(sessions.readToken(request)).toBe("token-value");
    expect(sessions.readToken(new Request("http://localhost"))).toBeNull();

    const socketRequest = new Request(
      "http://localhost/api/rooms/room-1/socket?access_token=socket-token",
    );
    expect(sessions.readSocketToken(socketRequest)).toBe("socket-token");
  });
});
