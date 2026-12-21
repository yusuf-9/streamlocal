import { env, exports } from "cloudflare:workers";
import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { expect, test, vi } from "vitest";
import { RoomChat } from "../../worker/core/rooms/chat";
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
type ChatEvent = Extract<ServerMessage, { type: "chat.sent" | "chat.message" }>;

function admit(displayName: string, roomId?: string) {
  return exports.default.fetch(
    origin +
      (roomId ? `/api/rooms/${roomId}/join` : "/api/rooms/create-and-join"),
    {
      method: "POST",
      body: JSON.stringify({
        ...(roomId ? {} : { name: "Movie night" }),
        displayName,
        turnstileToken: "fixture",
      }),
    },
  );
}

async function identity(
  name: string,
  roomId?: string,
): Promise<AdmissionResponse> {
  const response = await admit(name, roomId);
  expect(response.status).toBe(201);
  return admissionResponseSchema.parse(await response.json());
}

interface Connection {
  socket: WebSocket;
  frames: ServerMessage[];
  snapshot: Extract<ServerMessage, { type: "room.snapshot" }>["payload"];
}

async function connect(admission: AdmissionResponse): Promise<Connection> {
  const response = await exports.default.fetch(
    origin + socketPath(admission.roomId),
    {
      headers: {
        Upgrade: "websocket",
        Origin: origin,
        "Sec-WebSocket-Protocol": `room-v1, ${admission.token}`,
      },
    },
  );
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

function sendChat(
  socket: WebSocket,
  requestId: string,
  clientMessageId: string,
  body: string,
): void {
  socket.send(
    JSON.stringify({
      type: "chat.send",
      requestId,
      payload: { clientMessageId, body },
    }),
  );
}

function isFrame<T extends ServerMessage["type"]>(
  frame: ServerMessage,
  type: T,
): frame is Extract<ServerMessage, { type: T }> {
  return frame.type === type;
}

async function waitForFrame<T extends ServerMessage["type"]>(
  connection: Connection,
  type: T,
  predicate: (frame: Extract<ServerMessage, { type: T }>) => boolean = () =>
    true,
): Promise<Extract<ServerMessage, { type: T }>> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    for (const frame of connection.frames)
      if (isFrame(frame, type) && predicate(frame)) return frame;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${type}.`);
}

function chatMessages(connection: Connection): ChatEvent[] {
  return connection.frames.flatMap((frame) =>
    frame.type === "chat.sent" || frame.type === "chat.message" ? [frame] : [],
  );
}

function rowCount(roomId: string): Promise<number> {
  return runInDurableObject(env.ROOMS.getByName(roomId), (_room, context) =>
    Number(
      context.storage.sql
        .exec("SELECT COUNT(*) AS count FROM chat_messages")
        .one().count,
    ),
  );
}

test("persists before acknowledgement, broadcasts only to others and includes history in later snapshots", async () => {
  const host = await identity("Host");
  const viewer = await identity("Viewer", host.roomId);
  const hostConnection = await connect(host);
  const viewerConnection = await connect(viewer);
  try {
    const body = "Hello 🌍\nsecond line";
    sendChat(hostConnection.socket, "chat-1", "client-1", body);
    const sent = await waitForFrame(hostConnection, "chat.sent");
    expect(sent).toMatchObject({
      type: "chat.sent",
      requestId: "chat-1",
      payload: {
        clientMessageId: "client-1",
        participantId: host.participantId,
        displayName: "Host",
        body,
        createdAt: NOW,
      },
    });
    expect(await rowCount(host.roomId)).toBe(1);

    const broadcast = await waitForFrame(viewerConnection, "chat.message");
    expect(broadcast.payload).toEqual(sent.payload);
    expect(
      hostConnection.frames.some(({ type }) => type === "chat.message"),
    ).toBe(false);
    expect(
      viewerConnection.frames.some(({ type }) => type === "chat.sent"),
    ).toBe(false);

    const late = await identity("Late", host.roomId);
    const lateConnection = await connect(late);
    try {
      expect(lateConnection.snapshot.messages).toEqual([sent.payload]);
    } finally {
      lateConnection.socket.close();
    }
  } finally {
    hostConnection.socket.close();
    viewerConnection.socket.close();
  }
});

test("duplicate and concurrent submissions return the persisted message without another broadcast", async () => {
  const host = await identity("Host");
  const viewer = await identity("Viewer", host.roomId);
  const hostConnection = await connect(host);
  const viewerConnection = await connect(viewer);
  const stub = env.ROOMS.getByName(host.roomId);
  try {
    sendChat(hostConnection.socket, "first", "same-client", "Hello");
    const first = await waitForFrame(
      hostConnection,
      "chat.sent",
      ({ requestId }) => requestId === "first",
    );
    sendChat(hostConnection.socket, "second", "same-client", "Hello");
    const second = await waitForFrame(
      hostConnection,
      "chat.sent",
      ({ requestId }) => requestId === "second",
    );
    expect(second.payload).toEqual(first.payload);
    expect(second.requestId).toBe("second");

    sendChat(hostConnection.socket, "third", "concurrent", "Together");
    sendChat(hostConnection.socket, "fourth", "concurrent", "Together");
    const third = await waitForFrame(
      hostConnection,
      "chat.sent",
      ({ requestId }) => requestId === "third",
    );
    const fourth = await waitForFrame(
      hostConnection,
      "chat.sent",
      ({ requestId }) => requestId === "fourth",
    );
    expect(fourth.payload.id).toBe(third.payload.id);

    await expect.poll(() => chatMessages(viewerConnection).length).toBe(2);
    expect(await rowCount(host.roomId)).toBe(2);

    await evictDurableObject(stub, { webSockets: "hibernate" });
    sendChat(hostConnection.socket, "after-eviction", "same-client", "Hello");
    const revived = await waitForFrame(
      hostConnection,
      "chat.sent",
      ({ requestId }) => requestId === "after-eviction",
    );
    expect(revived.payload).toEqual(first.payload);
    expect(chatMessages(viewerConnection)).toHaveLength(2);
    expect(await rowCount(host.roomId)).toBe(2);
  } finally {
    hostConnection.socket.close();
    viewerConnection.socket.close();
  }
}, 20_000);

test("different participants may reuse a client message id and many messages are not rate limited", async () => {
  const host = await identity("Host");
  const viewer = await identity("Viewer", host.roomId);
  const hostConnection = await connect(host);
  const viewerConnection = await connect(viewer);
  try {
    sendChat(hostConnection.socket, "host", "shared", "From host");
    sendChat(viewerConnection.socket, "viewer", "shared", "From viewer");
    const hostMessage = await waitForFrame(
      hostConnection,
      "chat.sent",
      ({ requestId }) => requestId === "host",
    );
    const viewerMessage = await waitForFrame(
      viewerConnection,
      "chat.sent",
      ({ requestId }) => requestId === "viewer",
    );
    expect(viewerMessage.payload.id).not.toBe(hostMessage.payload.id);
    expect(viewerMessage.payload.participantId).toBe(viewer.participantId);

    for (let index = 0; index < 6; index += 1)
      sendChat(
        hostConnection.socket,
        `burst-${index}`,
        `burst-${index}`,
        `M${index}`,
      );
    await expect
      .poll(
        () =>
          hostConnection.frames.filter(
            (frame) =>
              frame.type === "chat.sent" &&
              frame.requestId.startsWith("burst-"),
          ).length,
      )
      .toBe(6);
    expect(
      hostConnection.frames.some(
        (frame) =>
          frame.type === "error" && frame.payload.code === "CHAT_INVALID",
      ),
    ).toBe(false);
    expect(await rowCount(host.roomId)).toBe(8);
  } finally {
    hostConnection.socket.close();
    viewerConnection.socket.close();
  }
});

test("rejects malformed, invalid and oversized bodies without affecting the room", async () => {
  const host = await identity("Host");
  const viewer = await identity("Viewer", host.roomId);
  const hostConnection = await connect(host);
  const viewerConnection = await connect(viewer);
  try {
    const invalidBodies = ["", "   ", "a".repeat(2_001), "broken \ud800"];
    for (const [index, body] of invalidBodies.entries())
      sendChat(
        hostConnection.socket,
        `invalid-${index}`,
        `client-${index}`,
        body,
      );
    await expect
      .poll(
        () =>
          hostConnection.frames.filter(
            (frame) =>
              frame.type === "error" && frame.payload.code === "CHAT_INVALID",
          ).length,
      )
      .toBe(3);
    await expect
      .poll(
        () =>
          hostConnection.frames.filter(
            (frame) =>
              frame.type === "error" && frame.payload.code === "INVALID_INPUT",
          ).length,
      )
      .toBe(1);

    hostConnection.socket.send(
      JSON.stringify({
        type: "chat.send",
        requestId: "wrong-type",
        payload: { clientMessageId: "client", body: 42 },
      }),
    );
    hostConnection.socket.send(
      JSON.stringify({
        type: "chat.send",
        requestId: "unknown-field",
        payload: {
          clientMessageId: "client",
          body: "Hello",
          participantId: viewer.participantId,
        },
      }),
    );
    await expect
      .poll(
        () =>
          hostConnection.frames.filter(
            (frame) =>
              frame.type === "error" && frame.payload.code === "INVALID_INPUT",
          ).length,
      )
      .toBe(3);
    hostConnection.socket.send("x".repeat(16_385));
    await expect
      .poll(() =>
        hostConnection.frames.find(
          (frame) => frame.type === "error" && frame.requestId === undefined,
        ),
      )
      .toMatchObject({ payload: { code: "INVALID_INPUT" } });

    expect(await rowCount(host.roomId)).toBe(0);
    expect(chatMessages(viewerConnection)).toHaveLength(0);
    sendChat(hostConnection.socket, "valid", "valid", "Still works");
    await expect
      .poll(() => hostConnection.frames.at(-1))
      .toMatchObject({ type: "chat.sent", requestId: "valid" });
  } finally {
    hostConnection.socket.close();
    viewerConnection.socket.close();
  }
});

test("full history keeps chronological order and departed attribution across reuse and succession", async () => {
  const host = await identity("Host");
  const viewer = await identity("Lin", host.roomId);
  const hostConnection = await connect(host);
  const viewerConnection = await connect(viewer);
  const stub = env.ROOMS.getByName(host.roomId);
  let replacementConnection: Connection | null = null;
  try {
    sendChat(hostConnection.socket, "one", "one", "First");
    await waitForFrame(hostConnection, "chat.sent");
    await stub.setTime(NOW + 1_000);
    sendChat(viewerConnection.socket, "two", "two", "Second");
    await waitForFrame(viewerConnection, "chat.sent");
    await stub.setTime(NOW + 2_000);
    sendChat(hostConnection.socket, "three", "three", "Third");
    await waitForFrame(hostConnection, "chat.sent");

    viewerConnection.socket.send(
      JSON.stringify({ type: "room.leave", requestId: "leave", payload: {} }),
    );
    await waitForFrame(viewerConnection, "room.left");
    const replacement = await identity("Lin", host.roomId);
    replacementConnection = await connect(replacement);
    expect(replacementConnection.snapshot.messages).toEqual([
      expect.objectContaining({
        body: "First",
        createdAt: NOW,
        participantId: host.participantId,
      }),
      expect.objectContaining({
        body: "Second",
        createdAt: NOW + 1_000,
        participantId: viewer.participantId,
        displayName: "Lin",
      }),
      expect.objectContaining({
        body: "Third",
        createdAt: NOW + 2_000,
        participantId: host.participantId,
      }),
    ]);

    hostConnection.socket.send(
      JSON.stringify({
        type: "room.leave",
        requestId: "host-leave",
        payload: {},
      }),
    );
    await waitForFrame(hostConnection, "room.left");
    const hostChange = await waitForFrame(
      replacementConnection,
      "host.changed",
    );
    expect(hostChange.payload.participantId).toBe(replacement.participantId);

    const afterSuccession = await identity("Observer", host.roomId);
    const observerConnection = await connect(afterSuccession);
    try {
      expect(observerConnection.snapshot.room.hostParticipantId).toBe(
        replacement.participantId,
      );
      expect(
        observerConnection.snapshot.messages.map(({ body }) => body),
      ).toEqual(["First", "Second", "Third"]);
    } finally {
      observerConnection.socket.close();
    }
  } finally {
    hostConnection.socket.close();
    replacementConnection?.socket.close();
  }
});

test("a non-Error persistence failure stays private and produces no success", async () => {
  const host = await identity("Host");
  const connection = await connect(host);
  const diagnostic = vi
    .spyOn(console, "error")
    .mockImplementation(() => undefined);
  const send = vi
    .spyOn(RoomChat.prototype, "send")
    .mockImplementationOnce(() => {
      throw { detail: "private fixture" };
    });
  try {
    sendChat(connection.socket, "failure", "failure", "Hello");
    await expect
      .poll(() => connection.frames.at(-1))
      .toMatchObject({
        type: "error",
        requestId: "failure",
        payload: {
          code: "UNAVAILABLE",
          message: "The room could not save your message. Try again.",
        },
      });
    expect(diagnostic).toHaveBeenCalledExactlyOnceWith(
      "Unexpected chat failure.",
    );
    expect(await rowCount(host.roomId)).toBe(0);
    expect(connection.frames.some((frame) => frame.type === "chat.sent")).toBe(
      false,
    );
  } finally {
    send.mockRestore();
    diagnostic.mockRestore();
    connection.socket.close();
  }
});

test("database failures do not acknowledge or broadcast and the socket remains usable", async () => {
  const host = await identity("Host");
  const viewer = await identity("Viewer", host.roomId);
  const hostConnection = await connect(host);
  const viewerConnection = await connect(viewer);
  const stub = env.ROOMS.getByName(host.roomId);
  try {
    await runInDurableObject(stub, (_room, context) => {
      context.storage.sql.exec(
        "CREATE TRIGGER fixture_chat_failure BEFORE INSERT ON chat_messages BEGIN SELECT RAISE(ABORT, 'fixture'); END",
      );
    });
    sendChat(hostConnection.socket, "failure", "failure", "Hello");
    await expect
      .poll(() => hostConnection.frames.at(-1))
      .toMatchObject({
        type: "error",
        requestId: "failure",
        payload: {
          code: "UNAVAILABLE",
          message: "The room could not save your message. Try again.",
        },
      });
    expect(await rowCount(host.roomId)).toBe(0);
    expect(chatMessages(viewerConnection)).toHaveLength(0);

    await runInDurableObject(stub, (_room, context) => {
      context.storage.sql.exec("DROP TRIGGER fixture_chat_failure");
    });
    sendChat(hostConnection.socket, "retry", "failure", "Hello");
    await waitForFrame(
      hostConnection,
      "chat.sent",
      ({ requestId }) => requestId === "retry",
    );
    expect(await rowCount(host.roomId)).toBe(1);
    await waitForFrame(viewerConnection, "chat.message");
  } finally {
    hostConnection.socket.close();
    viewerConnection.socket.close();
  }
});

test("termination and expiry remove chat data and reject submissions", async () => {
  const host = await identity("Host");
  const hostConnection = await connect(host);
  const stub = env.ROOMS.getByName(host.roomId);
  sendChat(hostConnection.socket, "one", "one", "Hello");
  await waitForFrame(hostConnection, "chat.sent");
  hostConnection.socket.send(
    JSON.stringify({ type: "room.terminate", requestId: "end", payload: {} }),
  );
  await waitForFrame(hostConnection, "room.closed");
  expect(await runDurableObjectAlarm(stub)).toBe(true);
  expect(
    await runInDurableObject(stub, (_room, context) =>
      context.storage.sql
        .exec(
          "SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'chat_messages'",
        )
        .toArray(),
    ),
  ).toEqual([]);

  const expiredHost = await identity("Expired host");
  const expiredConnection = await connect(expiredHost);
  const expiredStub = env.ROOMS.getByName(expiredHost.roomId);
  const closed = new Promise<CloseEvent>((resolve) =>
    expiredConnection.socket.addEventListener("close", resolve, { once: true }),
  );
  await expiredStub.setTime(expiredHost.expiresAt);
  sendChat(expiredConnection.socket, "late", "late", "Too late");
  await closed;
  expect(
    await runInDurableObject(
      expiredStub,
      (_room, context) =>
        context.storage.sql
          .exec("SELECT COUNT(*) AS count FROM chat_messages")
          .one().count,
    ),
  ).toBe(0);
});
