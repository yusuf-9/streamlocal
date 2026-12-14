import { expect, test, vi } from "vitest";
import { SessionService } from "../auth";
import { publicResponse, Server } from "./index";

test("returns the canonical error if signing or transport fails and keeps diagnostics free of credentials", async () => {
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
      rooms: {
        upgrade: vi.fn(),
        authorizeMedia: async () => ({ key: "fixture", expiresAt: 200_000 }),
      },
      signMedia: () => Promise.reject(new Error(token)),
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
      message: "This service is temporarily unavailable.",
    });
    expect(output).not.toHaveBeenCalled();
  } finally {
    output.mockRestore();
  }
});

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
