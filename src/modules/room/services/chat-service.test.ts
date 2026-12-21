import { expect, test, vi } from "vitest";
import type { ChatMessage } from "@/shared/contracts/domain";
import type { ErrorCode, Result } from "@/shared/contracts/http";
import { createRoomStore } from "../store/room.store";
import { ChatService, type ChatServiceNotice } from "./chat-service";

const roomId = "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41";
const participantId = "183cac1d-78fe-4d42-9871-0ddb2332812c";
const otherId = "2c309fe6-1d2a-4f0d-8a8a-8d8f6a5b4c3d";

const snapshot = {
  room: {
    id: roomId,
    name: "Movie night",
    status: "ACTIVE" as const,
    createdAt: 0,
    expiresAt: 90_000,
    hostParticipantId: participantId,
  },
  selfParticipantId: participantId,
  participants: [
    {
      id: participantId,
      displayName: "Ada",
      status: "CONNECTED" as const,
      joinedAt: 0,
      disconnectedAt: null,
    },
  ],
  messages: [] as ChatMessage[],
  video: null,
  upload: null,
  playback: { status: "IDLE" as const, positionSeconds: 0, updatedAt: 0 },
  participantPlaybacks: [],
  voiceSessions: [],
};

function authoritative(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: "d3bd6568-1f94-4b9f-9b8a-4f8d5f8f0f11",
    participantId,
    clientMessageId: "client-1",
    displayName: "Ada",
    body: "Hello",
    createdAt: 10,
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

function fixture(
  options: {
    maxLength?: number;
    send?: (
      clientMessageId: string,
      body: string,
    ) => Promise<Result<ChatMessage, ErrorCode>>;
  } = {},
) {
  const store = createRoomStore();
  store.getState().applySnapshot(snapshot);
  const notice = vi.fn<(notice: ChatServiceNotice) => void>();
  const send =
    options.send ??
    vi.fn(async (clientMessageId: string, body: string) => {
      return [
        authoritative({ clientMessageId, body, createdAt: 20 }),
        null,
      ] as Result<ChatMessage, ErrorCode>;
    });
  const chat = new ChatService({
    store,
    clock: () => 15,
    randomId: () => "generated-id",
    maxLength: options.maxLength ?? 2_000,
    send,
    onNotice: notice,
  });
  return { chat, store, notice, send };
}

test("queues a pending message, sends it and reconciles the acknowledgement", async () => {
  const pending = deferred<Result<ChatMessage, ErrorCode>>();
  const send = vi.fn(() => pending.promise);
  const { chat, store, notice } = fixture({ send });

  chat.send("Hello");

  expect(store.getState().outbox).toEqual([
    {
      clientMessageId: "generated-id",
      body: "Hello",
      displayName: "Ada",
      createdAt: 15,
      delivery: "PENDING",
    },
  ]);
  expect(send).toHaveBeenCalledWith("generated-id", "Hello");
  expect(notice).not.toHaveBeenCalled();

  const message = authoritative({
    clientMessageId: "generated-id",
    createdAt: 20,
  });
  pending.resolve([message, null]);
  await pending.promise;
  await Promise.resolve();

  expect(store.getState().snapshot?.messages).toEqual([message]);
  expect(store.getState().outbox).toEqual([]);
  expect(notice).not.toHaveBeenCalled();
  chat.dispose();
});

test("rejects an invalid body without queueing or sending", () => {
  const { chat, store, notice, send } = fixture({ maxLength: 5 });

  chat.send("   ");
  chat.send("sixsix");
  chat.send("\uD800");

  expect(store.getState().outbox).toEqual([]);
  expect(send).not.toHaveBeenCalled();
  expect(notice).toHaveBeenCalledTimes(3);
  expect(notice).toHaveBeenCalledWith({ type: "invalid" });
  chat.dispose();
});

test("reports unavailable when the snapshot or self participant is missing", () => {
  const { chat, store, notice, send } = fixture();
  store.getState().reset();

  chat.send("Hello");
  expect(notice).toHaveBeenCalledWith({ type: "unavailable" });
  expect(send).not.toHaveBeenCalled();

  store.getState().applySnapshot({ ...snapshot, participants: [] });
  notice.mockClear();
  chat.send("Hello");
  expect(notice).toHaveBeenCalledWith({ type: "unavailable" });
  expect(store.getState().outbox).toEqual([]);
  expect(send).not.toHaveBeenCalled();
  chat.dispose();
});

test("marks a failed send and retries with the original client message id", async () => {
  const send = vi
    .fn<
      (
        clientMessageId: string,
        body: string,
      ) => Promise<Result<ChatMessage, ErrorCode>>
    >()
    .mockResolvedValueOnce([null, "UNAVAILABLE"])
    .mockResolvedValueOnce([
      authoritative({ clientMessageId: "client-1", body: "Hello" }),
      null,
    ]);
  const { chat, store, notice } = fixture({ send });

  chat.send("Hello", "client-1");
  await vi.waitFor(() => {
    expect(store.getState().outbox).toEqual([
      expect.objectContaining({
        clientMessageId: "client-1",
        delivery: "FAILED",
      }),
    ]);
  });
  expect(notice).toHaveBeenCalledWith({
    type: "send-failed",
    code: "UNAVAILABLE",
  });

  chat.send("Hello", "client-1");
  expect(store.getState().outbox).toEqual([
    expect.objectContaining({
      clientMessageId: "client-1",
      delivery: "PENDING",
    }),
  ]);
  await vi.waitFor(() => {
    expect(store.getState().outbox).toEqual([]);
  });
  expect(send).toHaveBeenNthCalledWith(1, "client-1", "Hello");
  expect(send).toHaveBeenNthCalledWith(2, "client-1", "Hello");
  expect(store.getState().snapshot?.messages).toEqual([
    authoritative({ clientMessageId: "client-1", body: "Hello" }),
  ]);
  chat.dispose();
});

test("a late acknowledgement reconciles a failed message without duplicating it", async () => {
  const send = vi.fn(
    async () => [null, "UNAVAILABLE"] as Result<ChatMessage, ErrorCode>,
  );
  const { chat, store } = fixture({ send });

  chat.send("Hello", "client-1");
  await vi.waitFor(() => {
    expect(store.getState().outbox[0]?.delivery).toBe("FAILED");
  });

  const message = authoritative();
  store.getState().applyChatMessage(message);
  store.getState().applyChatMessage(message);

  expect(store.getState().snapshot?.messages).toEqual([message]);
  expect(store.getState().outbox).toEqual([]);
  chat.dispose();
});

test("a reconnect snapshot removes persisted outbox entries and keeps unsent ones", () => {
  const { chat, store } = fixture();
  store.getState().queueChat({
    clientMessageId: "client-1",
    body: "Persisted",
    displayName: "Ada",
    createdAt: 10,
  });
  store.getState().queueChat({
    clientMessageId: "client-2",
    body: "Never arrived",
    displayName: "Ada",
    createdAt: 11,
  });

  const persisted = authoritative({ body: "Persisted" });
  store.getState().applySnapshot({ ...snapshot, messages: [persisted] });

  expect(store.getState().snapshot?.messages).toEqual([persisted]);
  expect(store.getState().outbox).toEqual([
    expect.objectContaining({
      clientMessageId: "client-2",
      delivery: "PENDING",
    }),
  ]);
  chat.dispose();
});

test("another participant's matching client id does not reconcile this outbox", () => {
  const { chat, store } = fixture();
  store.getState().queueChat({
    clientMessageId: "shared-client-id",
    body: "My pending message",
    displayName: "Ada",
    createdAt: 10,
  });
  store.getState().failChat("shared-client-id");

  store.getState().applyChatMessage(
    authoritative({
      participantId: otherId,
      clientMessageId: "shared-client-id",
      displayName: "Lin",
    }),
  );

  expect(store.getState().outbox).toEqual([
    expect.objectContaining({
      clientMessageId: "shared-client-id",
      delivery: "FAILED",
    }),
  ]);
  chat.dispose();
});

test("ignores late completions after disposal and does not emit notices", async () => {
  const pending = deferred<Result<ChatMessage, ErrorCode>>();
  const send = vi.fn(() => pending.promise);
  const { chat, store, notice } = fixture({ send });

  chat.send("Hello", "client-1");
  expect(store.getState().outbox).toHaveLength(1);
  chat.dispose();
  store.getState().reset();

  pending.resolve([null, "UNAVAILABLE"]);
  await pending.promise;
  await Promise.resolve();

  expect(store.getState().outbox).toEqual([]);
  expect(store.getState().snapshot).toBeNull();
  expect(notice).not.toHaveBeenCalled();

  chat.send("After dispose", "client-2");
  expect(send).toHaveBeenCalledTimes(1);
  expect(notice).not.toHaveBeenCalled();
});

test("settles an unexpected send rejection without leaving the message pending", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const send = vi.fn(async () => {
      throw "socket exploded";
    });
    const { chat, store, notice } = fixture({ send });

    chat.send("Hello", "client-1");
    await vi.waitFor(() => {
      expect(store.getState().outbox[0]?.delivery).toBe("FAILED");
    });
    expect(notice).toHaveBeenCalledWith({
      type: "send-failed",
      code: "UNAVAILABLE",
    });
    expect(error).toHaveBeenCalledWith(
      "Chat message failed with an unexpected value.",
    );
    chat.dispose();
  } finally {
    error.mockRestore();
  }
});

test("settles an unexpected Error rejection without leaving the message pending", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const send = vi.fn(async () => {
      throw new Error("socket exploded");
    });
    const { chat, store, notice } = fixture({ send });

    chat.send("Hello", "client-1");
    await vi.waitFor(() => {
      expect(store.getState().outbox[0]?.delivery).toBe("FAILED");
    });
    expect(notice).toHaveBeenCalledWith({
      type: "send-failed",
      code: "UNAVAILABLE",
    });
    expect(error).toHaveBeenCalledWith(
      "Chat message failed with an unexpected error.",
      "Error",
    );
    chat.dispose();
  } finally {
    error.mockRestore();
  }
});
