import { describe, expect, it, vi } from "vitest";
import Config from "../config";
import SessionService from "../auth";
import Server from "./index";
import type RoomService from "../rooms/service";
import type { Env } from "../../types";

const snapshot = {
  roomId: "11111111-1111-4111-8111-111111111111",
  maxParticipants: 12,
  createdAt: 100,
  expiresAt: 86_400_100,
  hostParticipantId: "22222222-2222-4222-8222-222222222222",
  participants: [
    {
      id: "22222222-2222-4222-8222-222222222222",
      displayName: "Ada",
      role: "host" as const,
      presence: "active" as const,
      microphoneAvailable: false,
    },
  ],
  selfParticipantId: "22222222-2222-4222-8222-222222222222",
};

function createServer() {
  const rooms = {
    create: vi.fn(async () => snapshot),
    status: vi.fn(async () => ({
      roomId: snapshot.roomId,
      status: "active" as const,
      expiresAt: snapshot.expiresAt,
      participantCount: 1,
      maxParticipants: 12,
    })),
    join: vi.fn(async () => snapshot),
    restore: vi.fn(async () => snapshot),
    leave: vi.fn(async () => undefined),
    upgradeSocket: vi.fn(async () => new Response(null, { status: 426 })),
    initializeDevelopmentRoom: vi.fn(async () => undefined),
  } as unknown as RoomService;
  const env = {
    ASSETS: { fetch: async () => new Response("app") },
    ROOMS: {},
    MEDIA: {},
    APP_ENV: "development",
    MAX_PARTICIPANTS: "12",
    MAX_UPLOAD_BYTES: "2147483648",
    ROOM_TTL_SECONDS: "86400",
    RECONNECT_GRACE_SECONDS: "120",
  } as unknown as Env;
  const config = new Config(env);
  const verifier = { verify: vi.fn(async () => true) };
  const server = new Server({
    config,
    sessions: new SessionService(
      config.app.roomTtlSeconds,
      config.app.environment,
    ),
    rooms,
    assets: { fetch: async () => new Response("app") },
    turnstile: verifier,
  });
  return { server, rooms, verifier };
}

describe("Room HTTP routes", () => {
  it("creates a room only after verifying the challenge and sets a room-scoped session cookie", async () => {
    const { server, rooms, verifier } = createServer();
    const response = await server.fetch(
      new Request("http://localhost/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version: 1,
          displayName: "Ada",
          turnstileToken: "challenge",
        }),
      }),
    );

    expect(response.status).toBe(201);
    expect(verifier.verify).toHaveBeenCalledWith("challenge", undefined);
    expect(rooms.create).toHaveBeenCalledOnce();
    expect(response.headers.get("Set-Cookie")).toContain("HttpOnly");
    expect(response.headers.get("Set-Cookie")).toContain("SameSite=Lax");
    expect(response.headers.get("Set-Cookie")).toContain("Path=/api/rooms/");
    expect(await response.json()).toMatchObject({
      version: 1,
      snapshot: { hostParticipantId: snapshot.hostParticipantId },
    });
  });

  it("rejects a blank display name before creating a room", async () => {
    const { server, rooms, verifier } = createServer();
    const response = await server.fetch(
      new Request("http://localhost/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version: 1,
          displayName: "   ",
          turnstileToken: "challenge",
        }),
      }),
    );

    expect(response.status).toBe(400);
    expect(rooms.create).not.toHaveBeenCalled();
    expect(verifier.verify).not.toHaveBeenCalled();
  });

  it("returns limited room status before the viewer joins", async () => {
    const { server, rooms } = createServer();
    const response = await server.fetch(
      new Request(`http://localhost/api/rooms/${snapshot.roomId}`),
    );

    expect(response.status).toBe(200);
    expect(rooms.status).toHaveBeenCalledOnce();
    expect(await response.json()).toMatchObject({
      version: 1,
      kind: "active",
      participantCount: 1,
    });
  });

  it("restores the participant snapshot from the room-scoped session cookie", async () => {
    const { server, rooms } = createServer();
    const cookieName = `sl_${snapshot.roomId.replaceAll("-", "")}`;
    const response = await server.fetch(
      new Request(`http://localhost/api/rooms/${snapshot.roomId}`, {
        headers: { Cookie: `${cookieName}=session-token` },
      }),
    );

    expect(response.status).toBe(200);
    expect(rooms.restore).toHaveBeenCalledOnce();
    expect(await response.json()).toMatchObject({
      version: 1,
      kind: "joined",
      snapshot: { selfParticipantId: snapshot.selfParticipantId },
    });
  });

  it("joins with a listener-capable session and sets an HttpOnly cookie", async () => {
    const { server, rooms } = createServer();
    const response = await server.fetch(
      new Request(`http://localhost/api/rooms/${snapshot.roomId}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version: 1,
          displayName: "Sam",
          microphoneAvailable: false,
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(rooms.join).toHaveBeenCalledWith(
      snapshot.roomId,
      "Sam",
      expect.any(String),
      expect.any(Number),
      false,
    );
    expect(response.headers.get("Set-Cookie")).toContain("HttpOnly");
    expect(await response.json()).toMatchObject({
      version: 1,
      snapshot: { roomId: snapshot.roomId },
    });
  });

  it("does not create a room when Turnstile rejects the challenge", async () => {
    const { server, rooms, verifier } = createServer();
    verifier.verify.mockResolvedValue(false);
    const response = await server.fetch(
      new Request("http://localhost/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version: 1,
          displayName: "Ada",
          turnstileToken: "bad-challenge",
        }),
      }),
    );

    expect(response.status).toBe(403);
    expect(rooms.create).not.toHaveBeenCalled();
  });

  it("exposes public limits without leaking secrets", async () => {
    const { server } = createServer();
    const response = await server.fetch(
      new Request("http://localhost/api/config/public"),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      version: 1,
      turnstileSiteKey: null,
      maxParticipants: 12,
      maxUploadBytes: 2_147_483_648,
      roomTtlSeconds: 86_400,
    });
  });
});
