import { env, exports } from "cloudflare:workers";
import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { expect, test } from "vitest";
import { NOW } from "./worker";
import {
  admissionResponseSchema,
  type AdmissionResponse,
} from "../../src/shared/contracts/http";
import { socketPath } from "../../src/shared/contracts/paths";
import {
  parseServerFrame,
  type ServerMessage,
} from "../../src/shared/contracts/realtime";

const origin = "http://fixture.invalid";

function admit(
  displayName: string,
  roomId?: string,
  turnstileToken = "fixture",
) {
  const path = roomId
    ? `/api/rooms/${roomId}/join`
    : "/api/rooms/create-and-join";
  return exports.default.fetch(origin + path, {
    method: "POST",
    body: JSON.stringify({ displayName, turnstileToken }),
  });
}

test("creates a disconnected host and reserves Unicode names atomically", async () => {
  const response = await admit("  Straße  ");
  expect(response.status).toBe(201);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const host = admissionResponseSchema.parse(await response.json());
  expect(host.isHost).toBe(true);
  expect((await admit("Viewer", host.roomId, "denied")).status).toBe(403);
  const [duplicate, first, second] = await Promise.all([
    admit("STRASSE", host.roomId),
    admit("Éva", host.roomId),
    admit("E\u0301VA", host.roomId),
  ]);
  expect(await duplicate.json()).toMatchObject({ code: "NAME_TAKEN" });
  expect([first.status, second.status].sort()).toEqual([201, 409]);
});

test("a host receives a snapshot before a correlated leave and cannot reuse the JWT", async () => {
  const response = await admit("Host");
  expect(response.status).toBe(201);
  const host = admissionResponseSchema.parse(await response.json());
  const connect = () =>
    exports.default.fetch(origin + socketPath(host.roomId), {
      headers: {
        Upgrade: "websocket",
        Origin: origin,
        "Sec-WebSocket-Protocol": `room-v1, ${host.token}`,
      },
    });
  const upgraded = await connect();
  expect(upgraded.status).toBe(101);
  const socket = upgraded.webSocket;
  if (!socket) throw new Error("Missing local WebSocket");
  const receive = () =>
    new Promise((resolve) =>
      socket.addEventListener(
        "message",
        (event) => resolve(parseServerFrame(event.data)),
        { once: true },
      ),
    );
  try {
    const snapshot = receive();
    socket.accept();
    expect(await snapshot).toMatchObject({
      type: "room.snapshot",
      payload: {
        selfParticipantId: host.participantId,
        participants: [{ status: "CONNECTED" }],
        playback: { status: "IDLE", positionSeconds: 0 },
        messages: [],
        video: null,
        upload: null,
        participantPlaybacks: [],
        voiceSessions: [],
      },
    });
    const acknowledgement = receive();
    socket.send(
      JSON.stringify({ type: "room.leave", requestId: "leave", payload: {} }),
    );
    expect(await acknowledgement).toEqual({
      type: "room.left",
      requestId: "leave",
      payload: {},
    });
    expect((await connect()).status).toBe(403);
    expect((await admit("Host", host.roomId)).status).toBe(201);
  } finally {
    socket.close();
  }
});

test("termination removes the room and its R2 prefix", async () => {
  const response = await admit("Host");
  expect(response.status).toBe(201);
  const host = admissionResponseSchema.parse(await response.json());
  const key = `rooms/${host.roomId}/videos/fixture`;
  await env.MEDIA.put(key, "fixture");
  expect(await env.MEDIA.head(key)).not.toBeNull();
  const upgraded = await exports.default.fetch(
    origin + socketPath(host.roomId),
    {
      headers: {
        Upgrade: "websocket",
        Origin: origin,
        "Sec-WebSocket-Protocol": `room-v1, ${host.token}`,
      },
    },
  );
  const socket = upgraded.webSocket;
  if (!socket) throw new Error("Missing local WebSocket");
  const received: string[] = [];
  socket.addEventListener("message", (event) => {
    const frame = parseServerFrame(event.data);
    if (frame) received.push(frame.type);
    if (frame?.type === "room.snapshot")
      socket.send(
        JSON.stringify({
          type: "room.terminate",
          requestId: "end",
          payload: {},
        }),
      );
  });
  const closed = new Promise((resolve) =>
    socket.addEventListener("close", resolve, { once: true }),
  );
  socket.accept();
  await closed;
  expect(received).toEqual(["room.snapshot", "room.terminated", "room.closed"]);
  expect((await admit("Other", host.roomId)).status).toBe(404);
  expect(await runDurableObjectAlarm(env.ROOMS.getByName(host.roomId))).toBe(
    true,
  );
  expect(await env.MEDIA.head(key)).toBeNull();
});

async function identity(
  name: string,
  roomId?: string,
): Promise<AdmissionResponse> {
  const response = await admit(name, roomId);
  expect(response.status).toBe(201);
  return admissionResponseSchema.parse(await response.json());
}

function upgrade(admission: AdmissionResponse): Promise<Response> {
  return exports.default.fetch(origin + socketPath(admission.roomId), {
    headers: {
      Upgrade: "websocket",
      Origin: origin,
      "Sec-WebSocket-Protocol": `room-v1, ${admission.token}`,
    },
  });
}

async function connect(admission: AdmissionResponse): Promise<{
  socket: WebSocket;
  frames: ServerMessage[];
  snapshot: Extract<ServerMessage, { type: "room.snapshot" }>["payload"];
}> {
  const response = await upgrade(admission);
  expect(response.status).toBe(101);
  const socket = response.webSocket;
  if (!socket) throw new Error("Expected a local WebSocket.");
  const frames: ServerMessage[] = [];
  const first = new Promise<ServerMessage>((resolve, reject) => {
    socket.addEventListener("message", ({ data }) => {
      const message = parseServerFrame(data);
      if (!message) {
        reject(new Error("Invalid server frame."));
        return;
      }
      frames.push(message);
      resolve(message);
    });
  });
  socket.accept();
  const message = await first;
  if (message.type !== "room.snapshot")
    throw new Error("Expected snapshot first.");
  return { socket, frames, snapshot: message.payload };
}

test("concurrent final-slot claims count disconnected reservations", async () => {
  const host = await identity("Host");
  await identity("Reserved", host.roomId);
  const results = await Promise.all([
    admit("One", host.roomId),
    admit("Two", host.roomId),
  ]);
  expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
  const rejected = results.find(({ status }) => status === 409);
  expect(await rejected?.json()).toMatchObject({ code: "ROOM_FULL" });
});

test("a replacement socket fences stale callbacks and viewers cannot terminate", async () => {
  const host = await identity("Host");
  const viewer = await identity("Viewer", host.roomId);
  const first = await connect(host);
  const observer = await connect(viewer);
  const replacement = await connect(host);
  try {
    expect(replacement.snapshot.room.hostParticipantId).toBe(
      host.participantId,
    );
    expect(replacement.snapshot.participants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: host.participantId,
          status: "CONNECTED",
        }),
      ]),
    );
    observer.socket.send(
      JSON.stringify({ type: "room.terminate", requestId: "no", payload: {} }),
    );
    await expect
      .poll(() => observer.frames.at(-1))
      .toMatchObject({
        type: "error",
        requestId: "no",
        payload: { code: "FORBIDDEN" },
      });
    observer.socket.send("x".repeat(4097));
    await expect
      .poll(() => observer.frames.at(-1))
      .toMatchObject({
        type: "error",
        payload: { code: "INVALID_INPUT" },
      });
    expect(
      observer.frames.some(
        (frame) => frame.type === "participant.disconnected",
      ),
    ).toBe(false);
    replacement.socket.send(
      JSON.stringify({ type: "room.leave", requestId: "leave", payload: {} }),
    );
    await expect
      .poll(() => observer.frames.at(-1))
      .toMatchObject({
        type: "host.changed",
        payload: { participantId: viewer.participantId },
      });
  } finally {
    first.socket.close();
    replacement.socket.close();
    observer.socket.close();
  }
});

test("an unrecognised host frame is rejected without terminating the room", async () => {
  const host = await identity("Host");
  const connection = await connect(host);
  try {
    connection.socket.send(
      JSON.stringify({
        type: "playback.pause",
        requestId: "future-frame",
        payload: {},
      }),
    );
    await expect
      .poll(() => connection.frames.at(-1))
      .toMatchObject({
        type: "error",
        requestId: "future-frame",
        payload: { code: "INVALID_INPUT" },
      });
    expect(connection.frames.some(({ type }) => type === "room.closed")).toBe(
      false,
    );
    expect((await admit("Later", host.roomId)).status).toBe(201);
  } finally {
    connection.socket.close();
  }
});

test("initial reservation expires at the exact grace boundary and leaves vacant ownership", async () => {
  const host = await identity("Host");
  const stub = env.ROOMS.getByName(host.roomId);
  await stub.setTime(NOW + 1_000);
  const viewer = await identity("Later", host.roomId);
  await stub.setTime(NOW + 120_000);
  expect(await runDurableObjectAlarm(stub)).toBe(true);
  expect((await upgrade(host)).status).toBe(403);
  const room = await runInDurableObject(stub, (_room, context) =>
    context.storage.sql
      .exec("SELECT host_participant_id AS host FROM rooms")
      .one(),
  );
  expect(room.host).toBeNull();
  const connection = await connect(viewer);
  try {
    expect(connection.snapshot.room.hostParticipantId).toBe(
      viewer.participantId,
    );
    expect(connection.snapshot.participants.map(({ id }) => id)).toEqual([
      viewer.participantId,
    ]);
  } finally {
    connection.socket.close();
  }
});

test("expired room denies admission and retries cleanup after SQLite eviction", async () => {
  const host = await identity("Host");
  const stub = env.ROOMS.getByName(host.roomId);
  const key = `rooms/${host.roomId}/videos/orphan`;
  await env.MEDIA.put(key, "media");
  await stub.setTime(host.expiresAt);
  await stub.denyCleanup();
  expect(await runDurableObjectAlarm(stub)).toBe(true);
  expect((await admit("Other", host.roomId)).status).toBe(404);
  const inspect = () =>
    runInDurableObject(stub, async (_room, context) => ({
      tasks: context.storage.sql
        .exec("SELECT attempt_count AS attempts FROM cleanup_tasks")
        .toArray(),
      alarm: await context.storage.getAlarm(),
    }));
  expect(await inspect()).toEqual({
    tasks: [{ attempts: 1 }],
    alarm: host.expiresAt + 5_000,
  });
  expect(await env.MEDIA.head(key)).not.toBeNull();
  await evictDurableObject(stub);
  await stub.setTime(host.expiresAt + 4_999);
  expect(await runDurableObjectAlarm(stub)).toBe(true);
  expect(await inspect()).toEqual({
    tasks: [{ attempts: 1 }],
    alarm: host.expiresAt + 5_000,
  });
  await stub.setTime(host.expiresAt + 5_000);
  expect(await runDurableObjectAlarm(stub)).toBe(true);
  expect(await env.MEDIA.head(key)).toBeNull();
  await evictDurableObject(stub);
  expect((await admit("Other", host.roomId)).status).toBe(404);
  expect(
    await runInDurableObject(stub, async (_room, context) => ({
      tables: context.storage.sql
        .exec("SELECT name FROM sqlite_schema WHERE type = 'table'")
        .toArray(),
      alarm: await context.storage.getAlarm(),
    })),
  ).toEqual({ tables: [], alarm: null });
});

test("disconnect retains host and an authoritative reconnect restores the same participant", async () => {
  const host = await identity("Host");
  const observer = await identity("Observer", host.roomId);
  const original = await connect(host);
  const watcher = await connect(observer);
  original.socket.close();
  try {
    await expect
      .poll(() => watcher.frames.at(-1))
      .toMatchObject({
        type: "participant.disconnected",
        payload: { participantId: host.participantId, disconnectedAt: NOW },
      });
    await env.ROOMS.getByName(host.roomId).setTime(NOW + 119_999);
    const returned = await connect(host);
    try {
      expect(returned.snapshot.selfParticipantId).toBe(host.participantId);
      expect(returned.snapshot.room.hostParticipantId).toBe(host.participantId);
      expect(returned.snapshot.participants).toHaveLength(2);
      await expect
        .poll(() => watcher.frames.at(-1))
        .toMatchObject({
          type: "participant.connected",
          payload: { participantId: host.participantId },
        });
    } finally {
      returned.socket.close();
    }
  } finally {
    watcher.socket.close();
  }
});

test("a hibernating socket keeps its principal across forced eviction", async () => {
  const host = await identity("Host");
  const stub = env.ROOMS.getByName(host.roomId);
  const connection = await connect(host);
  try {
    await evictDurableObject(stub, { webSockets: "hibernate" });
    connection.socket.send(
      JSON.stringify({
        type: "room.leave",
        requestId: "after-eviction",
        payload: {},
      }),
    );
    await expect
      .poll(() => connection.frames.at(-1))
      .toMatchObject({
        type: "room.left",
        requestId: "after-eviction",
      });
    expect((await upgrade(host)).status).toBe(403);
  } finally {
    connection.socket.close();
  }
}, 20_000);

test("host grace expiry chooses a connected successor by admission time and ID", async () => {
  const host = await identity("Host");
  const one = await identity("One", host.roomId);
  const two = await identity("Two", host.roomId);
  const hostSocket = await connect(host);
  const first = await connect(one);
  const second = await connect(two);
  const successor = [one.participantId, two.participantId].sort()[0];
  try {
    hostSocket.socket.close();
    await expect
      .poll(() => first.frames.at(-1))
      .toMatchObject({
        type: "participant.disconnected",
        payload: { participantId: host.participantId },
      });
    const stub = env.ROOMS.getByName(host.roomId);
    await stub.setTime(NOW + 120_000);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    for (const connection of [first, second]) {
      await expect
        .poll(() => connection.frames.at(-1))
        .toMatchObject({
          type: "host.changed",
          payload: { participantId: successor },
        });
      expect(connection.frames).toContainEqual({
        type: "participant.left",
        payload: { participantId: host.participantId },
      });
    }
    expect((await upgrade(host)).status).toBe(403);
  } finally {
    first.socket.close();
    second.socket.close();
  }
});
