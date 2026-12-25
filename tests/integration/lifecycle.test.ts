import { Playback } from "../../worker/core/rooms/playback";
import { RoomMembership } from "../../worker/core/rooms/membership";
import { RoomLifecycle } from "../../worker/core/rooms/lifecycle";
import { env, exports } from "cloudflare:workers";
import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { CleanupRepository } from "../../worker/core/rooms/cleanup-repository";
import Config from "../../worker/core/config";
import * as r2 from "../../worker/services/r2-signer";
import { expect, test, vi } from "vitest";
import { applyMigrations } from "./migrations";
import { NOW, FIXTURE_SECRET } from "./worker";
import { SessionService } from "../../worker/core/auth";
import {
  admissionResponseSchema,
  membershipResponseSchema,
  type AdmissionResponse,
} from "../../src/shared/contracts/http";
import {
  invitationPath,
  mediaPath,
  membershipPath,
  socketPath,
} from "../../src/shared/contracts/paths";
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
    body: JSON.stringify({
      ...(roomId ? {} : { name: "Movie night" }),
      displayName,
      turnstileToken,
    }),
  });
}

test("invitations expose only the active room name without caching membership data", async () => {
  const host = admissionResponseSchema.parse(
    await (await admit("Host")).json(),
  );
  const response = await exports.default.fetch(
    origin + invitationPath(host.roomId),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.json()).toEqual({ name: "Movie night" });
  const missing = await exports.default.fetch(
    origin + invitationPath(crypto.randomUUID()),
  );
  expect(missing.status).toBe(404);
});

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
    const order: string[] = [];
    socket.addEventListener("message", () => {
      order.push("message");
    });
    const closed = new Promise<void>((resolve) =>
      socket.addEventListener(
        "close",
        () => {
          order.push("close");
          resolve();
        },
        { once: true },
      ),
    );
    const acknowledgement = receive();
    socket.send(
      JSON.stringify({ type: "room.leave", requestId: "leave", payload: {} }),
    );
    expect(await acknowledgement).toEqual({
      type: "room.left",
      requestId: "leave",
      payload: {},
    });
    await closed;
    expect(order).toEqual(["message", "close"]);
    expect((await connect()).status).toBe(403);
    expect((await admit("Host", host.roomId)).status).toBe(201);
  } finally {
    socket.close();
  }
});

test("membership revalidation reports current eligibility without changing reservations", async () => {
  const host = await identity("Host");
  const viewer = await identity("Viewer", host.roomId);
  const stub = env.ROOMS.getByName(host.roomId);
  const check = (roomId: string, token: string) =>
    exports.default.fetch(origin + membershipPath(roomId), {
      headers: { Authorization: `Bearer ${token}` },
    });

  const current = await check(host.roomId, host.token);
  expect(current.status).toBe(200);
  expect(current.headers.get("Cache-Control")).toBe("no-store");
  expect(membershipResponseSchema.parse(await current.json())).toEqual({
    roomId: host.roomId,
    participantId: host.participantId,
  });
  expect((await check(host.roomId, "not-a-jwt")).status).toBe(401);
  const missingParticipant = await new SessionService(
    FIXTURE_SECRET,
    () => NOW,
  ).issue(
    { roomId: host.roomId, participantId: crypto.randomUUID() },
    host.expiresAt,
  );
  expect((await check(host.roomId, missingParticipant)).status).toBe(403);
  const unknownRoom = crypto.randomUUID();
  const unknownRoomToken = await new SessionService(
    FIXTURE_SECRET,
    () => NOW,
  ).issue(
    { roomId: unknownRoom, participantId: crypto.randomUUID() },
    NOW + 60_000,
  );
  const missingRoom = await check(unknownRoom, unknownRoomToken);
  expect(missingRoom.status).toBe(404);
  expect(await missingRoom.json()).toMatchObject({
    code: "ROOM_UNAVAILABLE",
  });

  const live = await connect(host);
  try {
    live.socket.send(
      JSON.stringify({ type: "room.leave", requestId: "leave", payload: {} }),
    );
    await expect
      .poll(() => live.frames.at(-1))
      .toMatchObject({ type: "room.left", requestId: "leave" });
  } finally {
    live.socket.close();
  }
  expect((await check(host.roomId, host.token)).status).toBe(403);
  await stub.setTime(NOW + 119_999);
  expect((await check(host.roomId, viewer.token)).status).toBe(200);
  await stub.setTime(NOW + 120_000);
  const readAlarm = () =>
    runInDurableObject(stub, (_room, context) => context.storage.getAlarm());
  const alarm = await readAlarm();
  expect(alarm).toBe(NOW + 120_000);
  const expired = await check(host.roomId, viewer.token);
  expect(await readAlarm()).toBe(alarm);
  expect(expired.status).toBe(403);
  expect(await expired.json()).toMatchObject({ code: "FORBIDDEN" });
  const statuses = await runInDurableObject(stub, (_room, context) =>
    context.storage.sql
      .exec("SELECT id, status FROM participants ORDER BY id")
      .toArray(),
  );
  expect(statuses).toEqual(
    [
      { id: host.participantId, status: "LEFT" },
      { id: viewer.participantId, status: "DISCONNECTED" },
    ].sort((a, b) => a.id.localeCompare(b.id)),
  );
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

test("a position report before playback returns an uncorrelated error", async () => {
  const connection = await connect(await identity("Host"));
  try {
    connection.socket.send(
      JSON.stringify({
        type: "playback.position",
        payload: {
          videoId: crypto.randomUUID(),
          status: "PAUSED",
          positionSeconds: 0,
        },
      }),
    );
    await expect
      .poll(() => connection.frames.at(-1))
      .toMatchObject({
        type: "error",
        payload: { code: "INVALID_INPUT" },
      });
    expect(connection.frames.at(-1)).not.toHaveProperty("requestId");
  } finally {
    connection.socket.close();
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

const sendUpload = async (
  client: Awaited<ReturnType<typeof connect>>,
  type: string,
  payload: unknown,
) => {
  const requestId = crypto.randomUUID();
  client.socket.send(JSON.stringify({ requestId, type, payload }));
  const reply = () =>
    client.frames.find((f) => "requestId" in f && f.requestId === requestId);
  await expect.poll(reply).toBeDefined();
  return reply();
};
const uploadStart = () => ({
  filename: "sample.mp4",
  fileSizeBytes: 2000000000,
  durationSeconds: 72,
  width: 640,
  height: 480,
  frameRate: 30,
  videoCodec: "h264",
  audioCodec: null,
  hasSubtitles: false,
  videoTrack: 0,
  audioTrack: null,
  subtitleTrack: null,
  startId: crypto.randomUUID(),
});
async function prepareGrant() {
  const admission = await identity("Host");
  const host = await connect(admission);
  const viewerAdmission = await identity("Viewer", admission.roomId);
  const viewer = await connect(viewerAdmission);
  const stub = env.ROOMS.getByName(admission.roomId);
  const started = await sendUpload(host, "upload.start", uploadStart());
  if (started?.type !== "upload.started") throw new Error("Missing start");
  const videoId = started.payload.video.id;
  const manifest = {
    videoId,
    init: "init.mp4",
    playlist: "playlist.m3u8",
    subtitle: null,
    offset: 0,
    segments: [{ name: "seg_000.m4s", durationSeconds: 72 }],
  };
  return { admission, host, viewerAdmission, viewer, stub, videoId, manifest };
}

test("metrics count a replacement once and exclude retries, failed joins and reconnects", async () => {
  await applyMigrations();
  const { host, viewer, viewerAdmission, manifest } = await prepareGrant();
  viewer.socket.close();
  await expect
    .poll(() => host.frames.at(-1)?.type)
    .toBe("participant.disconnected");
  const returned = await connect(viewerAdmission);
  try {
    expect((await admit("Host", viewerAdmission.roomId)).status).toBe(409);
    let videoId = manifest.videoId;
    for (const videosPlayed of [1, 2]) {
      if (videosPlayed === 2) {
        await sendUpload(host, "upload.discard", { videoId });
        const next = await sendUpload(host, "upload.start", uploadStart());
        if (next?.type !== "upload.started") throw new Error("Missing start");
        videoId = next.payload.video.id;
      }
      await sendUpload(host, "upload.authorize", { ...manifest, videoId });
      const progress = {
        videoId,
        uploadedSegments: 1,
        availableDurationSeconds: 72,
        interrupted: false,
      };
      for (let attempt = 0; attempt < 2; attempt++)
        expect(
          await sendUpload(host, "upload.progress", progress),
        ).toMatchObject({
          type: "upload.progress.accepted",
        });
      const position = { videoId, positionSeconds: 1 };
      expect(await sendUpload(host, "playback.pause", position)).toMatchObject({
        type: "playback.updated",
        payload: { status: "PAUSED" },
      });
      expect(await sendUpload(host, "playback.play", position)).toMatchObject({
        type: "playback.updated",
        payload: { status: "PLAYING" },
      });
      await expect
        .poll(async () =>
          (await exports.default.fetch(origin + "/api/metrics")).json(),
        )
        .toEqual({ roomsCreated: 1, videosPlayed, usersJoined: 2 });
    }
  } finally {
    host.socket.close();
    returned.socket.close();
  }
});

test("playback still commits and replies when metrics storage is unavailable", async () => {
  await env.CLIENT_ERRORS.exec("DROP TABLE IF EXISTS daily_metrics");
  const { host, viewer, manifest } = await prepareGrant();
  try {
    await sendUpload(host, "upload.authorize", manifest);
    const progress = {
      videoId: manifest.videoId,
      uploadedSegments: 1,
      availableDurationSeconds: 72,
      interrupted: false,
    };
    expect(await sendUpload(host, "upload.progress", progress)).toMatchObject({
      type: "upload.progress.accepted",
    });
    await expect
      .poll(() =>
        viewer.frames.some((frame) => frame.type === "playback.started"),
      )
      .toBe(true);
    expect(
      await sendUpload(host, "playback.pause", {
        videoId: manifest.videoId,
        positionSeconds: 1,
      }),
    ).toMatchObject({
      type: "playback.updated",
      payload: { status: "PAUSED" },
    });
    const metrics = await exports.default.fetch(origin + "/api/metrics");
    expect(metrics.status).toBe(503);
  } finally {
    host.socket.close();
    viewer.socket.close();
  }
});

test("a non-Error journal failure after deletion is sanitized and retried", async () => {
  const host = await identity("Host");
  const stub = env.ROOMS.getByName(host.roomId);
  const key = `rooms/${host.roomId}/videos/orphan`;
  await env.MEDIA.put(key, "fixture");
  await stub.setTime(host.expiresAt);
  const diagnostic = vi
    .spyOn(console, "error")
    .mockImplementation(() => undefined);
  const completion = vi
    .spyOn(CleanupRepository.prototype, "complete")
    .mockImplementationOnce(() => {
      throw { detail: "private journal fixture" };
    });
  try {
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await env.MEDIA.head(key)).toBeNull();
    expect(diagnostic).toHaveBeenCalledExactlyOnceWith(
      "Unexpected cleanup journal failure.",
    );
    const retryAt = host.expiresAt + 5000;
    expect(
      await runInDurableObject(stub, async (_room, context) => ({
        task: context.storage.sql
          .exec("SELECT attempt_count,next_retry_at FROM cleanup_tasks")
          .one(),
        alarm: await context.storage.getAlarm(),
      })),
    ).toEqual({
      task: { attempt_count: 1, next_retry_at: retryAt },
      alarm: retryAt,
    });
    await evictDurableObject(stub);
    await stub.setTime(retryAt);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(completion).toHaveBeenCalledTimes(2);
    expect(
      await runInDurableObject(stub, (_room, context) =>
        context.storage.sql
          .exec("SELECT name FROM sqlite_schema WHERE type='table'")
          .toArray(),
      ),
    ).toEqual([]);
  } finally {
    completion.mockRestore();
    diagnostic.mockRestore();
  }
});

test.each(["terminal", "discard"])(
  "a failed %s task deletion retries after R2 success without publishing completion",
  async (mode) => {
    const { host, viewer, admission, stub, videoId } = await prepareGrant();
    const key =
      "rooms/" + admission.roomId + "/videos/" + videoId + "/init.mp4";
    await env.MEDIA.put(key, "fixture");
    try {
      await runInDurableObject(stub, (_room, context) => {
        context.storage.sql.exec(
          "CREATE TRIGGER fail_task_delete BEFORE DELETE ON cleanup_tasks BEGIN SELECT RAISE(ABORT, 'fixture'); END",
        );
      });
      if (mode === "terminal") {
        expect(await sendUpload(host, "room.terminate", {})).toMatchObject({
          type: "room.terminated",
        });
      } else {
        expect(
          await sendUpload(host, "upload.discard", { videoId }),
        ).toMatchObject({ type: "upload.discard.accepted" });
      }
      expect(await runDurableObjectAlarm(stub)).toBe(true);
      expect(await env.MEDIA.head(key)).toBeNull();
      const state = await runInDurableObject(stub, async (_room, context) => {
        const { sql } = context.storage;
        sql.exec("DROP TRIGGER fail_task_delete");
        return {
          task: sql
            .exec("SELECT attempt_count,next_retry_at FROM cleanup_tasks")
            .one(),
          room: sql.exec("SELECT status FROM rooms").one(),
          video: sql.exec("SELECT id FROM videos").one(),
          upload: sql.exec("SELECT status FROM uploads").one(),
          alarm: await context.storage.getAlarm(),
        };
      });
      expect(state).toEqual({
        task: { attempt_count: 1, next_retry_at: NOW + 5000 },
        room: { status: mode === "terminal" ? "TERMINATING" : "ACTIVE" },
        video: { id: videoId },
        upload: { status: mode === "terminal" ? "PROCESSING" : "DISCARDING" },
        alarm: NOW + 5000,
      });
      const discarded = () =>
        viewer.frames.filter((frame) => frame.type === "video.discarded");
      await expect.poll(discarded).toHaveLength(mode === "terminal" ? 0 : 1);
      await evictDurableObject(stub, { webSockets: "hibernate" });
      await stub.setTime(NOW + 5000);
      expect(await runDurableObjectAlarm(stub)).toBe(true);
      if (mode === "terminal") {
        expect(
          await runInDurableObject(stub, (_room, context) =>
            context.storage.sql
              .exec("SELECT name FROM sqlite_schema WHERE type='table'")
              .toArray(),
          ),
        ).toEqual([]);
        expect(discarded()).toHaveLength(0);
      } else {
        await expect.poll(discarded).toMatchObject([
          {
            type: "video.discarded",
            payload: { videoId, playback: { status: "IDLE" } },
          },
        ]);
        expect(
          await runInDurableObject(stub, (_room, context) =>
            context.storage.sql
              .exec(
                "SELECT id FROM videos UNION ALL SELECT id FROM uploads UNION ALL SELECT id FROM cleanup_tasks",
              )
              .toArray(),
          ),
        ).toEqual([]);
        expect(
          await sendUpload(host, "upload.start", uploadStart()),
        ).toMatchObject({ type: "upload.started" });
        expect(discarded()).toHaveLength(1);
      }
    } finally {
      host.socket.close();
      viewer.socket.close();
    }
  },
);

test("an unavailable signer configuration leaves the upload in processing", async () => {
  const { host, viewer, manifest, stub } = await prepareGrant();
  const config = vi
    .spyOn(Config.prototype, "getR2SignerConfig")
    .mockImplementationOnce(() => {
      throw new Error("fixture");
    });
  try {
    expect(await sendUpload(host, "upload.authorize", manifest)).toMatchObject({
      type: "error",
      payload: {
        code: "UNAVAILABLE",
        message: "The room could not create upload links. Try again.",
      },
    });
    expect(
      await runInDurableObject(stub, (_room, context) =>
        context.storage.sql.exec("SELECT status,sweep_at FROM uploads").one(),
      ),
    ).toEqual({ status: "PROCESSING", sweep_at: null });
    expect(host.frames.some((frame) => frame.type === "upload.updated")).toBe(
      false,
    );
  } finally {
    config.mockRestore();
    host.socket.close();
    viewer.socket.close();
  }
});

test.each([
  "replace",
  "host",
  "owner",
  "discard",
  "terminate",
  "expire",
  "failure",
])("a deferred PUT grant is fenced across %s", async (change) => {
  const { admission, host, viewerAdmission, viewer, stub, videoId, manifest } =
    await prepareGrant();
  const signer = vi.spyOn(r2, "signedR2Url");
  try {
    await runInDurableObject(stub, async (room, context) => {
      const [socket] = context.getWebSockets(admission.participantId);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let replacement: typeof host | undefined;
      signer.mockImplementation(async () => {
        await gate;
        if (change === "failure") throw { detail: "private fixture" };
        return "https://fixture.r2.cloudflarestorage.com/object";
      });
      const pending = room.webSocketMessage(
        socket,
        JSON.stringify({
          type: "upload.authorize",
          requestId: "pending",
          payload: manifest,
        }),
      );
      try {
        expect(signer).toHaveBeenCalled();
        const { sweep_at } = context.storage.sql
          .exec<{ sweep_at: number }>("SELECT sweep_at FROM uploads")
          .one();
        expect(sweep_at).toBeGreaterThan(NOW + 300000);
        switch (change) {
          case "replace":
            replacement = await connect(admission);
            break;
          case "host":
            context.storage.sql.exec(
              "UPDATE rooms SET host_participant_id=?",
              viewerAdmission.participantId,
            );
            break;
          case "owner":
            context.storage.sql.exec(
              "UPDATE uploads SET participant_id=?",
              viewerAdmission.participantId,
            );
            break;
          case "discard":
            await room.webSocketMessage(
              socket,
              JSON.stringify({
                type: "upload.discard",
                requestId: "discard",
                payload: { videoId },
              }),
            );
            break;
          case "terminate":
            await room.webSocketMessage(
              socket,
              JSON.stringify({
                type: "room.terminate",
                requestId: "end",
                payload: {},
              }),
            );
            break;
          case "expire":
            room.setTime(sweep_at - 300000);
            break;
        }
      } finally {
        release();
        await pending;
        if (replacement) {
          expect(
            replacement.frames.some(
              (frame) => frame.type === "upload.authorized",
            ),
          ).toBe(false);
          replacement.socket.close();
        }
      }
    });
    signer.mockRestore();
    if (change === "terminate") {
      await expect.poll(() => host.frames.at(-1)?.type).toBe("room.closed");
    } else if (change !== "replace") {
      await expect
        .poll(() =>
          host.frames.find(
            (f) => "requestId" in f && f.requestId === "pending",
          ),
        )
        .toMatchObject({
          type: "error",
          payload: { code: change === "failure" ? "UNAVAILABLE" : "FORBIDDEN" },
        });
    }
    for (const connection of [host, viewer]) {
      expect(
        connection.frames.some((frame) => frame.type === "upload.authorized"),
      ).toBe(false);
    }
    if (change === "failure") {
      expect(
        await sendUpload(host, "upload.authorize", manifest),
      ).toMatchObject({ type: "upload.authorized" });
    }
  } finally {
    signer.mockRestore();
    host.socket.close();
    viewer.socket.close();
  }
});

test("an immediate replacement survives the retired video's cleanup", async () => {
  const { host, viewer, stub, videoId } = await prepareGrant();
  expect(await sendUpload(host, "upload.discard", { videoId })).toMatchObject({
    type: "upload.discard.accepted",
  });
  const replacement = await sendUpload(host, "upload.start", uploadStart());
  expect(replacement).toMatchObject({ type: "upload.started" });
  if (replacement?.type !== "upload.started")
    throw new Error("missing replacement");
  const next = replacement.payload.video.id;
  expect(next).not.toBe(videoId);
  await runDurableObjectAlarm(stub);
  expect(
    await runInDurableObject(stub, (_room, ctx) =>
      ctx.storage.sql.exec("SELECT id FROM videos").one(),
    ),
  ).toEqual({ id: next });
  host.socket.close();
  viewer.socket.close();
});

test("host publishes monotonic video once and sweeps late writes after discard", async () => {
  const admission = await identity("Host");
  const host = await connect(admission);
  const viewer = await connect(await identity("Viewer", admission.roomId));
  const start = uploadStart();
  expect(await sendUpload(viewer, "upload.start", start)).toMatchObject({
    type: "error",
    payload: { code: "FORBIDDEN" },
  });
  expect(
    await sendUpload(host, "upload.start", {
      ...start,
      fileSizeBytes: 2000000001,
    }),
  ).toMatchObject({ type: "error" });
  const created = await sendUpload(host, "upload.start", start);
  if (created?.type !== "upload.started") throw new Error("missing upload");
  const videoId = created.payload.video.id;
  expect(await sendUpload(host, "upload.start", start)).toMatchObject({
    payload: { video: { id: videoId } },
  });
  const manifest = {
    videoId,
    init: "init.mp4",
    playlist: "playlist.m3u8",
    subtitle: null,
    offset: 0,
    segments: Array.from({ length: 12 }, (_, i) => ({
      name: "seg_" + String(i).padStart(3, "0") + ".m4s",
      durationSeconds: 6,
    })),
  };
  expect(await sendUpload(host, "upload.authorize", manifest)).toMatchObject({
    type: "upload.authorized",
  });
  for (const count of [9, 10, 10]) {
    expect(
      await sendUpload(host, "upload.progress", {
        videoId,
        uploadedSegments: count,
        availableDurationSeconds: count * 6,
        interrupted: false,
      }),
    ).toMatchObject({
      payload: { playback: { status: count === 9 ? "IDLE" : "PLAYING" } },
    });
  }
  for (const client of [host, viewer])
    expect(
      client.frames.filter((f) => f.type === "playback.started"),
    ).toHaveLength(1);
  expect(
    await sendUpload(viewer, "playback.play", { videoId, positionSeconds: 1 }),
  ).toMatchObject({ payload: { code: "FORBIDDEN" } });
  expect(
    await sendUpload(host, "playback.seek", { videoId, positionSeconds: 61 }),
  ).toMatchObject({ payload: { code: "INVALID_INPUT" } });
  expect(
    await sendUpload(host, "playback.end", { videoId, positionSeconds: 60 }),
  ).toMatchObject({ type: "error" });
  expect(
    await sendUpload(host, "playback.pause", { videoId, positionSeconds: 11 }),
  ).toMatchObject({ type: "playback.updated", payload: { status: "PAUSED" } });
  expect(
    await sendUpload(host, "playback.seek", { videoId, positionSeconds: 21 }),
  ).toMatchObject({ payload: { status: "PAUSED", positionSeconds: 21 } });
  viewer.socket.send(
    JSON.stringify({
      type: "playback.position",
      payload: { videoId, positionSeconds: 12, status: "BUFFERING" },
    }),
  );
  await expect
    .poll(() => host.frames.at(-1))
    .toMatchObject({
      type: "participant.playback.updated",
      payload: { positionSeconds: 12, status: "BUFFERING" },
    });
  expect(viewer.frames.at(-1)).toMatchObject({
    type: "playback.changed",
    payload: { positionSeconds: 21 },
  });
  const late = await connect(await identity("Late", admission.roomId));
  expect(late.frames[0]).toMatchObject({
    payload: {
      playback: { positionSeconds: 21, status: "PAUSED" },
      participantPlaybacks: [{ positionSeconds: 12 }],
    },
  });
  late.socket.close();
  const key = "rooms/" + admission.roomId + "/videos/" + videoId + "/init.mp4";
  expect(await env.MEDIA.head(key)).toBeNull();
  await env.MEDIA.put(key, "uploaded");
  expect(await sendUpload(host, "upload.discard", { videoId })).toMatchObject({
    payload: { playback: { status: "IDLE" } },
  });
  expect(await sendUpload(host, "upload.authorize", manifest)).toMatchObject({
    type: "error",
  });
  const stub = env.ROOMS.getByName(admission.roomId);
  await runDurableObjectAlarm(stub);
  expect(await env.MEDIA.get(key)).toBeNull();
  expect(await sendUpload(host, "upload.start", start)).toMatchObject({
    type: "error",
  });
  await env.MEDIA.put(key, "late media");
  expect(await (await env.MEDIA.get(key))?.text()).toBe("late media");
  await evictDurableObject(stub, { webSockets: "hibernate" });
  await stub.setTime(NOW + 601000);
  await runDurableObjectAlarm(stub);
  expect(await env.MEDIA.get(key)).toBeNull();
  expect(await sendUpload(host, "upload.start", start)).toMatchObject({
    type: "error",
  });
});

async function startSharedPlayback() {
  const admission = await identity("Host");
  const host = await connect(admission);
  const viewerAdmission = await identity("Viewer", admission.roomId);
  const viewer = await connect(viewerAdmission);
  const started = await sendUpload(host, "upload.start", uploadStart());
  if (started?.type !== "upload.started") throw new Error("Missing start");
  const videoId = started.payload.video.id;
  const manifest = {
    videoId,
    init: "init.mp4",
    playlist: "playlist.m3u8",
    subtitle: null,
    offset: 0,
    segments: [
      { name: "seg_000.m4s", durationSeconds: 60 },
      { name: "seg_001.m4s", durationSeconds: 12 },
    ],
  };
  const signed = await sendUpload(host, "upload.authorize", manifest);
  if (signed?.type !== "upload.authorized") throw new Error("Missing grants");
  const key =
    "rooms/" + admission.roomId + "/videos/" + videoId + "/seg_000.m4s";
  expect(Object.keys(signed.payload).sort()).toEqual([
    "expiresAt",
    "urls",
    "videoId",
  ]);
  expect(
    new URL(signed.payload.urls["seg_000.m4s"]).searchParams.get(
      "X-Amz-SignedHeaders",
    ),
  ).toBe("host");
  const prefix = key.slice(0, key.lastIndexOf("/") + 1);
  expect((await env.MEDIA.list({ prefix })).objects).toEqual([]);
  await env.MEDIA.put(key, "published");
  expect(
    await sendUpload(host, "upload.progress", {
      videoId,
      uploadedSegments: 1,
      availableDurationSeconds: 60,
      interrupted: false,
    }),
  ).toMatchObject({
    payload: { video: { availability: "PARTIALLY_AVAILABLE" } },
  });
  return { admission, host, viewerAdmission, viewer, manifest, videoId, key };
}

test.each([false, true])(
  "departure rollback preserves reports and succession respects eviction=%s",
  async (evict) => {
    const { admission, host, viewerAdmission, viewer, videoId } =
      await startSharedPlayback();
    const stub = env.ROOMS.getByName(admission.roomId);
    try {
      host.socket.send(
        JSON.stringify({
          type: "playback.position",
          payload: { videoId, status: "PLAYING", positionSeconds: 7 },
        }),
      );
      await expect
        .poll(() => viewer.frames.at(-1)?.type)
        .toBe("participant.playback.updated");
      viewer.socket.send(
        JSON.stringify({
          type: "playback.position",
          payload: { videoId, status: "BUFFERING", positionSeconds: 12 },
        }),
      );
      await expect
        .poll(() => host.frames.at(-1)?.type)
        .toBe("participant.playback.updated");
      await runInDurableObject(stub, async (room, context) => {
        const [socket] = context.getWebSockets(admission.participantId);
        context.storage.sql.exec(
          "CREATE TRIGGER fail_adoption AFTER UPDATE ON room_playback BEGIN SELECT RAISE(ABORT, 'fixture'); END",
        );
        await room.webSocketMessage(
          socket,
          JSON.stringify({
            type: "room.leave",
            requestId: "failed",
            payload: {},
          }),
        );
        context.storage.sql.exec("DROP TRIGGER fail_adoption");
      });
      await expect
        .poll(() => host.frames.at(-1))
        .toEqual({
          type: "error",
          requestId: "failed",
          payload: {
            code: "UNAVAILABLE",
            message: "The room could not confirm your departure.",
          },
        });
      const retry = await connect(admission);
      try {
        expect(retry.snapshot.room.hostParticipantId).toBe(
          admission.participantId,
        );
        expect(retry.snapshot.participants).toContainEqual(
          expect.objectContaining({
            id: admission.participantId,
            status: "CONNECTED",
          }),
        );
        expect(retry.snapshot.upload?.status).toBe("UPLOADING");
        expect(retry.snapshot.playback).toMatchObject({
          status: "PLAYING",
          positionSeconds: 7,
        });
        expect(retry.snapshot.participantPlaybacks).toMatchObject([
          { participantId: admission.participantId, positionSeconds: 7 },
          {
            participantId: viewerAdmission.participantId,
            positionSeconds: 12,
            status: "BUFFERING",
          },
        ]);
        expect(
          viewer.frames.some(
            (frame) =>
              frame.type === "host.changed" ||
              frame.type === "participant.left",
          ),
        ).toBe(false);
        if (evict) await evictDurableObject(stub, { webSockets: "hibernate" });
        expect(await sendUpload(retry, "room.leave", {})).toMatchObject({
          type: "room.left",
        });
        const successor = await connect(viewerAdmission);
        try {
          expect(successor.snapshot.room.hostParticipantId).toBe(
            viewerAdmission.participantId,
          );
          expect(successor.snapshot.playback).toMatchObject({
            status: "PLAYING",
            positionSeconds: evict ? 7 : 12,
          });
          expect(
            successor.snapshot.participantPlaybacks.map(
              (report) => report.participantId,
            ),
          ).toEqual(evict ? [] : [viewerAdmission.participantId]);
        } finally {
          successor.socket.close();
        }
      } finally {
        retry.socket.close();
      }
    } finally {
      host.socket.close();
      viewer.socket.close();
    }
  },
);

test("successor can retain or discard interrupted media but cannot resume", async () => {
  const { admission, host, viewerAdmission, viewer, manifest, videoId, key } =
    await startSharedPlayback();
  viewer.socket.send(
    JSON.stringify({
      type: "playback.position",
      payload: { videoId, positionSeconds: 14, status: "PAUSED" },
    }),
  );
  await expect
    .poll(() => host.frames.at(-1)?.type)
    .toBe("participant.playback.updated");
  await sendUpload(host, "room.leave", {});
  await expect.poll(() => viewer.frames.at(-1)?.type).toBe("host.changed");
  const successor = await connect(viewerAdmission);
  expect(successor.snapshot.playback).toMatchObject({
    status: "PAUSED",
    positionSeconds: 14,
  });
  expect(successor.snapshot.upload).toMatchObject({
    status: "INTERRUPTED",
    uploadedSegments: 1,
  });
  expect(successor.snapshot.video?.availableDurationSeconds).toBe(60);
  expect(
    await sendUpload(successor, "upload.authorize", manifest),
  ).toMatchObject({ type: "error" });
  expect(
    await sendUpload(successor, "upload.discard", { videoId }),
  ).toMatchObject({ type: "upload.discard.accepted" });
  const stub = env.ROOMS.getByName(admission.roomId);
  await stub.denyCleanup();
  await runDurableObjectAlarm(stub);
  expect(await env.MEDIA.head(key)).toBeTruthy();
  await evictDurableObject(stub);
  await stub.setTime(NOW + 5000);
  await runDurableObjectAlarm(stub);
  expect(await env.MEDIA.head(key)).toBeNull();
});

test("completion is trusted, irreversible and idempotent for a short video", async () => {
  const admission = await identity("Host");
  const host = await connect(admission);
  const started = await sendUpload(host, "upload.start", {
    ...uploadStart(),
    durationSeconds: 2,
  });
  if (started?.type !== "upload.started") throw new Error("Missing start");
  const videoId = started.payload.video.id;
  await sendUpload(host, "upload.authorize", {
    videoId,
    init: "init.mp4",
    playlist: "playlist.m3u8",
    subtitle: null,
    offset: 0,
    segments: [{ name: "seg_000.m4s", durationSeconds: 2 }],
  });
  expect(
    await sendUpload(host, "upload.progress", {
      videoId,
      uploadedSegments: 1,
      availableDurationSeconds: 2,
      interrupted: false,
    }),
  ).toMatchObject({ payload: { playback: { status: "IDLE" } } });
  await env.MEDIA.delete(
    "rooms/" + admission.roomId + "/videos/" + videoId + "/playlist.m3u8",
  );
  for (let attempt = 0; attempt < 2; attempt++)
    expect(
      await sendUpload(host, "upload.complete", { videoId }),
    ).toMatchObject({
      payload: {
        upload: { status: "COMPLETED" },
        video: { availability: "FULLY_AVAILABLE" },
        playback: { status: "PLAYING" },
      },
    });
  expect(host.frames.filter((f) => f.type === "playback.started")).toHaveLength(
    1,
  );
  expect(
    await sendUpload(host, "playback.end", { videoId, positionSeconds: 1 }),
  ).toMatchObject({ type: "error" });
  expect(
    await sendUpload(host, "playback.end", { videoId, positionSeconds: 2 }),
  ).toMatchObject({ type: "playback.updated", payload: { status: "ENDED" } });
  const replay = await connect(await identity("Replay", admission.roomId));
  expect(replay.snapshot.playback.status).toBe("ENDED");
  expect(
    await sendUpload(host, "playback.play", { videoId, positionSeconds: 0 }),
  ).toMatchObject({ payload: { status: "PLAYING" } });
  await expect
    .poll(() => replay.frames.at(-1))
    .toMatchObject({
      type: "playback.changed",
      payload: { status: "PLAYING", positionSeconds: 0 },
    });
  replay.socket.close();
  expect(await sendUpload(host, "upload.discard", { videoId })).toMatchObject({
    type: "error",
  });
  expect(await sendUpload(host, "upload.start", uploadStart())).toMatchObject({
    type: "error",
  });
});

test("failed room commands keep their request ID and explain which operation failed", async () => {
  const host = await connect(await identity("Host"));
  const play = vi
    .spyOn(Playback.prototype, "command")
    .mockImplementationOnce(() => {
      throw new Error("private");
    });
  const leave = vi
    .spyOn(RoomMembership.prototype, "leave")
    .mockImplementationOnce(() => {
      throw "private";
    });
  const end = vi
    .spyOn(RoomLifecycle.prototype, "terminate")
    .mockRejectedValueOnce(new Error("private"));
  try {
    for (const [type, payload, message] of [
      [
        "playback.play",
        { videoId: crypto.randomUUID(), positionSeconds: 1 },
        "The room could not update playback.",
      ],
      ["room.leave", {}, "The room could not confirm your departure."],
      ["room.terminate", {}, "The room could not confirm that it was closed."],
    ] as const) {
      expect(await sendUpload(host, type, payload)).toMatchObject({
        type: "error",
        payload: { code: "UNAVAILABLE", message },
      });
    }
  } finally {
    play.mockRestore();
    leave.mockRestore();
    end.mockRestore();
    host.socket.close();
  }
});

test("retired prefixes recover independently and stale commands cannot control replacement playback", async () => {
  const { host, viewer, admission, videoId, manifest, key } =
    await startSharedPlayback();
  const stub = env.ROOMS.getByName(admission.roomId);
  const segment = (id: string) =>
    exports.default.fetch(
      origin + mediaPath(admission.roomId, id, "seg_000.m4s"),
      {
        headers: { Authorization: "Bearer " + admission.token },
        redirect: "manual",
      },
    );
  async function publishNext() {
    const started = await sendUpload(host, "upload.start", uploadStart());
    if (started?.type !== "upload.started")
      throw new Error("Missing replacement");
    const id = started.payload.video.id;
    expect(
      await sendUpload(host, "upload.authorize", { ...manifest, videoId: id }),
    ).toMatchObject({ type: "upload.authorized" });
    const newKey = key.replace(videoId, id);
    await env.MEDIA.put(newKey, "replacement");
    expect(
      await sendUpload(host, "upload.progress", {
        videoId: id,
        uploadedSegments: 1,
        availableDurationSeconds: 60,
        interrupted: false,
      }),
    ).toMatchObject({ payload: { playback: { status: "PLAYING" } } });
    return { id, key: newKey };
  }
  try {
    expect((await segment(videoId)).status).toBe(307);
    expect(await sendUpload(host, "upload.discard", { videoId })).toMatchObject(
      { type: "upload.discard.accepted", payload: { videoId } },
    );
    expect((await segment(videoId)).status).toBe(403);
    await stub.denyCleanup();
    await runDurableObjectAlarm(stub);
    expect(await env.MEDIA.head(key)).toBeTruthy();
    await evictDurableObject(stub, { webSockets: "hibernate" });
    await stub.setTime(NOW + 10000);
    const second = await publishNext();
    expect(
      await sendUpload(host, "upload.discard", { videoId: second.id }),
    ).toMatchObject({ type: "upload.discard.accepted" });
    await runDurableObjectAlarm(stub);
    expect(await env.MEDIA.head(key)).toBeNull();
    expect(await env.MEDIA.head(second.key)).toBeNull();
    await env.MEDIA.put(key, "late write");
    await env.MEDIA.put(second.key, "another late write");
    await stub.setTime(NOW + 20000);
    const third = await publishNext();
    expect((await segment(third.id)).status).toBe(307);
    expect((await segment(videoId)).status).toBe(403);
    expect(
      await sendUpload(host, "playback.pause", { videoId, positionSeconds: 1 }),
    ).toMatchObject({ type: "error" });
    expect(await sendUpload(host, "upload.discard", { videoId })).toMatchObject(
      { type: "error" },
    );
    expect(
      await sendUpload(host, "upload.progress", {
        videoId,
        uploadedSegments: 2,
        availableDurationSeconds: 72,
        interrupted: false,
      }),
    ).toMatchObject({ type: "error" });
    await evictDurableObject(stub, { webSockets: "hibernate" });
    await stub.setTime(NOW + 601000);
    await runDurableObjectAlarm(stub);
    expect(await env.MEDIA.head(key)).toBeNull();
    expect(await env.MEDIA.head(second.key)).toBeTruthy();
    const late = await connect(await identity("Late", admission.roomId));
    expect(late.snapshot).toMatchObject({
      video: { id: third.id },
      playback: { status: "PLAYING" },
      participantPlaybacks: [],
    });
    late.socket.close();
    expect(
      await sendUpload(host, "playback.pause", {
        videoId: third.id,
        positionSeconds: 2,
      }),
    ).toMatchObject({ type: "playback.updated" });
    expect(
      viewer.frames.filter((f) => f.type === "video.discarded"),
    ).toHaveLength(2);
    await stub.setTime(NOW + 611000);
    await runDurableObjectAlarm(stub);
    expect(await env.MEDIA.head(second.key)).toBeNull();
    expect(await env.MEDIA.head(third.key)).toBeTruthy();
    expect(
      await runInDurableObject(stub, (_r, c) =>
        c.storage.sql.exec("SELECT video_id FROM uploads").one(),
      ),
    ).toEqual({ video_id: third.id });
  } finally {
    host.socket.close();
    viewer.socket.close();
  }
});

test("terminal room purge waits for a replacement grant after the retired video's sweep", async () => {
  const { host, viewer, admission, videoId, manifest, key } =
    await startSharedPlayback();
  const stub = env.ROOMS.getByName(admission.roomId);
  expect(await sendUpload(host, "upload.discard", { videoId })).toMatchObject({
    type: "upload.discard.accepted",
  });
  await stub.setTime(NOW + 10000);
  const started = await sendUpload(host, "upload.start", uploadStart());
  if (started?.type !== "upload.started")
    throw new Error("Missing replacement");
  const next = started.payload.video.id;
  expect(
    await sendUpload(host, "upload.authorize", { ...manifest, videoId: next }),
  ).toMatchObject({ type: "upload.authorized" });
  expect(await sendUpload(host, "room.terminate", {})).toMatchObject({
    type: "room.terminated",
  });
  await runDurableObjectAlarm(stub);
  const replacementKey = key.replace(videoId, next);
  await env.MEDIA.put(key, "late old");
  await env.MEDIA.put(replacementKey, "late active");
  await evictDurableObject(stub);
  await stub.setTime(NOW + 601000);
  await runDurableObjectAlarm(stub);
  expect(await env.MEDIA.head(key)).toBeNull();
  expect(await env.MEDIA.head(replacementKey)).toBeTruthy();
  expect(
    await runInDurableObject(stub, (_room, c) =>
      c.storage.sql.exec("SELECT status FROM rooms").one(),
    ),
  ).toEqual({ status: "TERMINATING" });
  await stub.setTime(NOW + 611000);
  await runDurableObjectAlarm(stub);
  expect(await env.MEDIA.head(replacementKey)).toBeNull();
  expect(
    await runInDurableObject(stub, (_room, c) =>
      c.storage.sql
        .exec("SELECT name FROM sqlite_schema WHERE type='table'")
        .toArray(),
    ),
  ).toEqual([]);
  host.socket.close();
  viewer.socket.close();
});
