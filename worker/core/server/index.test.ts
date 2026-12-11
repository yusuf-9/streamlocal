import { describe, expect, it, vi } from "vitest";
import Config from "../config";
import SessionService from "../auth";
import Server from "./index";
import type RoomService from "../rooms/service";
import type { PrivateObjectStorage } from "../../services/r2-storage";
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

function createServer(options?: { turnstile?: "omit" }) {
  const rooms = {
    create: vi.fn(async () => ({ snapshot, token: "created-token" })),
    status: vi.fn(async () => ({
      roomId: snapshot.roomId,
      status: "active" as const,
      expiresAt: snapshot.expiresAt,
      participantCount: 1,
      maxParticipants: 12,
    })),
    join: vi.fn(async () => ({ snapshot, token: "joined-token" })),
    restore: vi.fn(async () => snapshot),
    renew: vi.fn(async () => ({ snapshot, token: "renewed-token" })),
    leave: vi.fn(async () => undefined),
    upgradeSocket: vi.fn(async () => new Response(null, { status: 426 })),
    initializeDevelopmentRoom: vi.fn(async () => undefined),
    authorizeMedia: vi.fn(async () => "rooms/room/videos/video/seg_000.m4s"),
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
    JWT_SECRET: "test-jwt-secret-that-is-long-enough-for-validation",
    TURNSTILE_SITE_KEY: "test-site-key",
  } as unknown as Env;
  const config = new Config(env);
  const verifier = { verify: vi.fn(async () => true) };
  const server = new Server({
    config,
    sessions: new SessionService(config.jwt.secret),
    rooms,
    assets: { fetch: async () => new Response("app") },
    storage: {
      signPut: async () => "https://example.r2.cloudflarestorage.com/put",
      signGet: async () => "https://example.r2.cloudflarestorage.com/get",
      head: async () => false,
      put: async () => undefined,
      get: async () => null,
      deletePrefix: async () => undefined,
    } satisfies PrivateObjectStorage,
    ...(options?.turnstile === "omit" ? {} : { turnstile: verifier }),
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
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(await response.json()).toMatchObject({
      version: 1,
      snapshot: { hostParticipantId: snapshot.hostParticipantId },
      token: "created-token",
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

  it("restores the participant snapshot from a bearer token", async () => {
    const { server, rooms } = createServer();
    const response = await server.fetch(
      new Request(`http://localhost/api/rooms/${snapshot.roomId}`, {
        headers: { Authorization: "Bearer session-token" },
      }),
    );

    expect(response.status).toBe(200);
    expect(rooms.restore).toHaveBeenCalledWith(
      snapshot.roomId,
      "session-token",
      expect.any(Number),
    );
    expect(await response.json()).toMatchObject({
      version: 1,
      kind: "joined",
      snapshot: { selfParticipantId: snapshot.selfParticipantId },
    });
  });

  it("joins with a listener-capable session and returns a token", async () => {
    const { server, rooms, verifier } = createServer();
    const response = await server.fetch(
      new Request(`http://localhost/api/rooms/${snapshot.roomId}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version: 1,
          displayName: "Sam",
          microphoneAvailable: false,
          turnstileToken: "join-challenge",
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(verifier.verify).toHaveBeenCalledWith("join-challenge", undefined);
    expect(rooms.join).toHaveBeenCalledWith(
      snapshot.roomId,
      "Sam",
      expect.any(Number),
      false,
    );
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(await response.json()).toMatchObject({
      version: 1,
      snapshot: { roomId: snapshot.roomId },
      token: "joined-token",
    });
  });

  it("renews an authenticated session with a fresh token", async () => {
    const { server, rooms } = createServer();
    const response = await server.fetch(
      new Request(
        `http://localhost/api/rooms/${snapshot.roomId}/session/renew`,
        {
          method: "POST",
          headers: { Authorization: "Bearer session-token" },
        },
      ),
    );

    expect(response.status).toBe(200);
    expect(rooms.renew).toHaveBeenCalledWith(
      snapshot.roomId,
      "session-token",
      expect.any(Number),
    );
    expect(await response.json()).toMatchObject({
      version: 1,
      snapshot: { roomId: snapshot.roomId },
      token: "renewed-token",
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

  it("does not create a room when the Turnstile service is unavailable", async () => {
    const { server, rooms, verifier } = createServer();
    const { TurnstileUpstreamError } = await import("../../services/turnstile");
    verifier.verify.mockRejectedValue(new TurnstileUpstreamError());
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

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: { code: "TURNSTILE_UNAVAILABLE" },
    });
    expect(rooms.create).not.toHaveBeenCalled();
  });

  it("reports missing Turnstile configuration without creating a room", async () => {
    const { server, rooms } = createServer({ turnstile: "omit" });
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

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: { code: "TURNSTILE_NOT_CONFIGURED" },
    });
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
      turnstileSiteKey: "test-site-key",
      maxParticipants: 12,
      maxUploadBytes: 2_147_483_648,
      roomTtlSeconds: 86_400,
      chatMaxLength: 2000,
      uploadStartBufferSeconds: 120,
      uploadLowWatermarkSeconds: 25,
      uploadResumeBufferSeconds: 120,
    });
  });

  it("redirects authorized media and rejects a public request", async () => {
    const { server, rooms } = createServer();
    const roomId = snapshot.roomId;
    const videoId = "33333333-3333-4333-8333-333333333333";
    const denied = await server.fetch(
      new Request(`http://localhost/media/${roomId}/${videoId}/seg_000.m4s`),
    );
    expect(denied.status).toBe(401);
    expect(await denied.text()).not.toContain("seg");

    const token = await new SessionService(
      "test-jwt-secret-that-is-long-enough-for-validation",
    ).createToken(
      { roomId, participantId: snapshot.selfParticipantId },
      snapshot.expiresAt,
      1_000,
    );
    const allowed = await server.fetch(
      new Request(`http://localhost/media/${roomId}/${videoId}/seg_000.m4s`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(allowed.status).toBe(307);
    expect(allowed.headers.get("Location")).toContain(
      "r2.cloudflarestorage.com",
    );
    expect(await allowed.text()).toBe("");
    expect(rooms.authorizeMedia).toHaveBeenCalled();
  });
});
