import { Server } from "../../worker/core/server";
import { env, exports } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { expect, test, vi } from "vitest";
import { SessionService } from "../../worker/core/auth";
import { RoomRepository } from "../../worker/core/rooms/repository";
import { mediaPath, socketPath } from "../../src/shared/contracts/paths";
import { FIXTURE_SECRET, NOW } from "./worker";

const origin = "http://fixture.invalid";
const tokens = new SessionService(FIXTURE_SECRET, () => NOW);

async function fixture() {
  const roomId = crypto.randomUUID();
  const participantId = crypto.randomUUID();
  const videoId = crypto.randomUUID();
  const stub = env.ROOMS.getByName(roomId);
  await runInDurableObject(stub, (_instance, context) => {
    new RoomRepository(context.storage).initialize({
      roomId,
      participantId,
      createdAt: NOW - 1000,
      expiresAt: NOW + 50_900,
      name: "Movie night",
      displayName: "Ada",
    });
    const sql = context.storage.sql;
    sql.exec(
      `INSERT INTO videos (id, room_id, filename, file_size_bytes, duration_seconds, width, height, frame_rate, video_codec, has_subtitles, availability, available_duration_seconds, created_at)
        VALUES (?, ?, 'video.mp4', 100, 60, 640, 480, 30, 'h264', 1, 'PARTIALLY_AVAILABLE', 20, ?)`,
      videoId,
      roomId,
      NOW,
    );
    sql.exec(
      `INSERT INTO uploads (id, video_id, participant_id, status, uploaded_segments, created_at, updated_at)
       VALUES (?, ?, ?, 'UPLOADING', 1, ?, ?)`,
      crypto.randomUUID(),
      videoId,
      participantId,
      NOW,
      NOW,
    );
  });
  const token = await tokens.issue({ roomId, participantId }, NOW + 50_900);
  return { roomId, participantId, videoId, stub, token };
}

test("verifies room scope and origin before negotiating the one public protocol", async () => {
  const { roomId, participantId, stub, token } = await fixture();
  const websocket = (headers: HeadersInit, suffix = "") =>
    exports.default.fetch(origin + socketPath(roomId) + suffix, { headers });
  const offer = (jwt: string, requestOrigin = origin) => ({
    Upgrade: "websocket",
    Origin: requestOrigin,
    "Sec-WebSocket-Protocol": `room-v1, ${jwt}`,
  });
  expect(
    (
      await websocket(
        { Upgrade: "websocket", Origin: origin },
        "?access_token=placeholder",
      )
    ).status,
  ).toBe(401);
  expect(
    (await websocket(offer(token, "https://different.invalid"))).status,
  ).toBe(401);
  const otherToken = await tokens.issue(
    { roomId: crypto.randomUUID(), participantId },
    NOW + 50000,
  );
  expect((await websocket(offer(otherToken))).status).toBe(401);
  const expired = await new SessionService(
    FIXTURE_SECRET,
    () => NOW - 5000,
  ).issue({ roomId, participantId }, NOW);
  expect((await websocket(offer(expired))).status).toBe(401);
  const foreignIdentity = await tokens.issue(
    { roomId, participantId: crypto.randomUUID() },
    NOW + 50000,
  );
  expect((await websocket(offer(foreignIdentity))).status).toBe(403);
  const response = await websocket(offer(token));
  expect(response.status).toBe(101);
  expect(response.headers.get("Sec-WebSocket-Protocol")).toBe("room-v1");
  const socket = response.webSocket;
  if (!socket) throw new Error("Expected local WebSocket");
  try {
    const snapshot = new Promise((resolve) =>
      socket.addEventListener(
        "message",
        (event) => resolve(JSON.parse(String(event.data))),
        { once: true },
      ),
    );
    socket.accept();
    expect(await snapshot).toMatchObject({ type: "room.snapshot" });
    const result = new Promise((resolve) =>
      socket.addEventListener(
        "message",
        (event) => resolve(JSON.parse(String(event.data))),
        { once: true },
      ),
    );
    socket.send(
      JSON.stringify({
        type: "unknown.event",
        requestId: "correlation",
        payload: {},
      }),
    );
    expect(await result).toMatchObject({
      type: "error",
      requestId: "correlation",
      payload: { code: "INVALID_INPUT" },
    });
    const stored = await runInDurableObject(stub, (_instance, context) =>
      context
        .getWebSockets()
        .map((connection) => connection.deserializeAttachment()),
    );
    expect(stored).toEqual([{ participantId, roomId }]);
  } finally {
    socket.close();
  }
});

test("authorizes current media with Bearer only, caps 307 lifetime, and rejects departure", async () => {
  const { roomId, participantId, videoId, stub, token } = await fixture();
  const media = (filename: string, headers: HeadersInit, query = "") =>
    exports.default.fetch(
      origin + mediaPath(roomId, videoId, filename) + query,
      { headers, redirect: "manual" },
    );
  const headers = { Authorization: `Bearer ${token}` };
  const key = `rooms/${roomId}/videos/${videoId}/captions.vtt`;
  await env.MEDIA.put(key, "WEBVTT");
  try {
    expect(
      (await media("captions.vtt", {}, "?access_token=placeholder")).status,
    ).toBe(401);
    expect((await media("seg_001.m4s", headers)).status).toBe(403);
    expect((await media("wrong.mp4", headers)).status).toBe(403);
    for (const name of ["captions.vtt", "playlist.m3u8", "seg_000.m4s"]) {
      const response = await media(name, headers);
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(
        `https://media.invalid/rooms/${roomId}/videos/${videoId}/${name}?ttl=50`,
      );
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.text()).toBe("");
    }
    expect(await (await env.MEDIA.get(key))?.text()).toBe("WEBVTT");
    await runInDurableObject(stub, (_instance, context) => {
      context.storage.sql.exec(
        "UPDATE participants SET status = 'LEFT' WHERE id = ?",
        participantId,
      );
    });
    expect((await media("captions.vtt", headers)).status).toBe(403);
  } finally {
    await env.MEDIA.delete(key);
  }
});

test("admission bounds malformed and streamed input without reaching providers", async () => {
  const submit = (body: BodyInit) =>
    exports.default.fetch(origin + "/api/rooms/create-and-join", {
      method: "POST",
      body,
    });
  const valid = JSON.stringify({
    name: "Movie night",
    displayName: "Ada",
    turnstileToken: "fixture",
  });
  expect((await submit(valid.padEnd(16_384))).status).toBe(201);
  const oversized = await submit(valid.padEnd(16_385));
  expect(oversized.status).toBe(413);
  expect(await oversized.json()).toMatchObject({ code: "INVALID_INPUT" });
  expect((await submit(new Uint8Array([0xc3, 0x28]))).status).toBe(400);
  expect((await submit("{")).status).toBe(400);

  const chunk = new TextEncoder().encode(" ".repeat(9000));
  const stream = new ReadableStream({
    pull(controller) {
      controller.enqueue(chunk);
    },
  });
  expect((await submit(stream)).status).toBe(413);
  expect((await exports.default.fetch(origin + "/api/rooms")).status).toBe(404);
});

test("keeps superseded protocol and feature routes unreachable", async () => {
  const { roomId } = await fixture();
  const legacy = `/api/rooms/${roomId}`;
  const routes = [
    ["POST", "/api/rooms"],
    ["GET", legacy],
    ["GET", legacy + "/socket"],
    ["POST", legacy + "/session/renew"],
    ["POST", legacy + "/leave"],
    ["GET", legacy + "/chat"],
    ["POST", legacy + "/audio/turn"],
    ["POST", legacy + "/videos"],
    ["POST", "/api/_dev/rooms/" + roomId],
  ];
  for (const [method, path] of routes) {
    const response = await exports.default.fetch(origin + path, { method });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "NOT_FOUND" });
  }
});

test.each(["revocation", "expiry", "signed lifetime"])(
  "media signing rechecks %s before redirecting",
  async (change) => {
    const { roomId, videoId, participantId, stub, token } = await fixture();
    let now = NOW;
    let calls = 0;
    const server = new Server({
      assets: { fetch: vi.fn() },
      sessions: tokens,
      rooms: {
        invitation: vi.fn(),
        create: vi.fn(),
        join: vi.fn(),
        checkMembership: vi.fn(),
        upgrade: vi.fn(),
        authorizeMedia: (principal, videoId, name) =>
          stub.authorizeMedia(principal, videoId, name),
      },
      mediaTtlSeconds: 10,
      clock: () => now,
      randomId: () => crypto.randomUUID(),
      turnstile: { verify: async () => false },
      signMedia: async (_key, ttl) => {
        calls++;
        expect(ttl).toBe(10);
        if (change === "revocation") {
          await runInDurableObject(stub, (_room, context) => {
            context.storage.sql.exec(
              "UPDATE participants SET status='LEFT' WHERE id=?",
              participantId,
            );
          });
        } else {
          now += change === "expiry" ? 50900 : 10000;
          await stub.setTime(now);
        }
        return "https://media.invalid/private";
      },
    });
    const response = await server.fetch(
      new Request(origin + mediaPath(roomId, videoId, "captions.vtt"), {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(calls).toBe(1);
    expect(response.status).toBe(403);
    expect(response.headers.has("Location")).toBe(false);
    expect(await response.json()).toMatchObject({ code: "FORBIDDEN" });
  },
);
