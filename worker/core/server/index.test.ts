import type { RoomTransport } from "./dependencies";
import { expect, test, vi } from "vitest";
import { SessionService } from "../auth";
import { publicResponse, Server } from "./index";

test.each(["error", "primitive"])(
  "returns the canonical error for a %s signing failure without exposing credentials",
  async (failure) => {
    const roomId = "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41";
    const participantId = "183cac1d-78fe-4d42-9871-0ddb2332812c";
    const clock = () => 1000;
    const sessions = new SessionService(
      "dummy-fixture-credentials-with-32-bytes",
      clock,
    );
    const token = await sessions.issue({ roomId, participantId }, 200_000);
    const output = vi.spyOn(console, "error");
    try {
      const server = new Server({
        assets: { fetch: vi.fn() },
        sessions,
        mediaTtlSeconds: 90,
        clock,
        randomId: () => crypto.randomUUID(),
        turnstile: { verify: vi.fn() },
        rooms: {
          invitation: vi.fn(),
          create: vi.fn(),
          join: vi.fn(),
          checkMembership: vi.fn(),
          upgrade: vi.fn(),
          authorizeMedia: async () => ({ key: "fixture", expiresAt: 200_000 }),
        },
        signMedia: () =>
          Promise.reject(failure === "error" ? new Error(token) : token),
      });
      const response = await server.fetch(
        new Request(
          `https://test.invalid/api/rooms/${roomId}/videos/${participantId}/media/captions.vtt`,
          {
            headers: { Authorization: `Bearer ${token}` },
          },
        ),
      );
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        code: "UNAVAILABLE",
        message: "The media access link could not be created.",
      });
      expect(output).not.toHaveBeenCalled();
    } finally {
      output.mockRestore();
    }
  },
);

test("the public route shell falls back to the Vite entry for development only when the route is known", async () => {
  const assets = {
    fetch: vi.fn(async (incoming: Request) =>
      new URL(incoming.url).pathname === "/index.html"
        ? new Response("development shell")
        : new Response(null, { status: 404 }),
    ),
  };
  expect(
    await (
      await publicResponse(
        new Request("https://test.invalid/about"),
        assets,
        true,
      )
    ).text(),
  ).toBe("development shell");
  expect(
    (
      await publicResponse(
        new Request("https://test.invalid/unknown"),
        assets,
        true,
      )
    ).status,
  ).toBe(404);
  expect(
    (
      await publicResponse(
        new Request("https://test.invalid/api/unknown"),
        assets,
        true,
      )
    ).status,
  ).toBe(404);
  expect(
    (await publicResponse(new Request("https://test.invalid/about"), assets))
      .status,
  ).toBe(404);
});

test("admission expiring during token issuance never returns credentials or retries", async () => {
  let now = 1000;
  const clock = () => now;
  const sessions = new SessionService(
    "dummy-fixture-credentials-with-32-bytes",
    clock,
  );
  const verify = vi.fn(async () => true);
  const expiresAt = 2000;
  const create = vi.fn<RoomTransport["create"]>(
    async (roomId, participantId) => [
      { roomId, participantId, createdAt: now, expiresAt, isHost: true },
      null,
    ],
  );
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const issue = vi.spyOn(sessions, "issue").mockImplementation(async () => {
    await gate;
    return "fixture.token.value";
  });
  const server = new Server({
    assets: { fetch: vi.fn() },
    sessions,
    clock,
    randomId: () => crypto.randomUUID(),
    turnstile: { verify },
    rooms: {
      invitation: vi.fn(),
      create,
      join: vi.fn(),
      upgrade: vi.fn(),
      checkMembership: vi.fn(),
      authorizeMedia: vi.fn(),
    },
    mediaTtlSeconds: 90,
    signMedia: vi.fn(),
  });
  const pending = server.fetch(
    new Request("https://test.invalid/api/rooms/create-and-join", {
      method: "POST",
      body: JSON.stringify({
        name: "Movie night",
        displayName: "Host",
        turnstileToken: "fixture",
      }),
    }),
  );
  try {
    await expect.poll(() => issue.mock.calls.length).toBe(1);
    now = expiresAt;
  } finally {
    release();
  }
  const response = await pending;
  expect(response.status).toBe(404);
  const body = await response.json();
  expect(body).toMatchObject({ code: "ROOM_UNAVAILABLE" });
  expect(body).not.toHaveProperty("token");
  expect(create).toHaveBeenCalledOnce();
  expect(verify).toHaveBeenCalledOnce();
  expect(issue).toHaveBeenCalledOnce();
});
