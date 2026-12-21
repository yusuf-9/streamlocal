import { expect, test } from "vitest";
import type { ChatMessage } from "@/shared/contracts/domain";
import { createRoomStore } from "./room.store";

const roomId = "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41";
const participantId = "183cac1d-78fe-4d42-9871-0ddb2332812c";

const snapshot = {
  room: {
    id: roomId,
    name: "Movie night",
    status: "ACTIVE" as const,
    createdAt: 0,
    expiresAt: 1,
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
  messages: [],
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

test("room stores isolate state and clear their server projection", () => {
  const first = createRoomStore();
  const next = createRoomStore();
  first.getState().applySnapshot(snapshot);
  expect(first.getState().snapshot).toEqual(snapshot);
  expect(next.getState().snapshot).toBeNull();
  first.getState().queueChat({
    clientMessageId: "client-1",
    body: "Hello",
    displayName: "Ada",
    createdAt: 10,
  });
  first.getState().reset();
  expect(first.getState().snapshot).toBeNull();
  expect(first.getState().outbox).toEqual([]);
});

test("acknowledged messages reconcile their pending entry and are never duplicated", () => {
  const store = createRoomStore();
  store.getState().applySnapshot(snapshot);
  store.getState().queueChat({
    clientMessageId: "client-1",
    body: "Hello",
    displayName: "Ada",
    createdAt: 10,
  });
  expect(store.getState().outbox).toMatchObject([
    { clientMessageId: "client-1", delivery: "PENDING" },
  ]);

  const message = authoritative();
  store.getState().applyChatMessage(message);
  expect(store.getState().snapshot?.messages).toEqual([message]);
  expect(store.getState().outbox).toEqual([]);

  store.getState().applyChatMessage(message);
  expect(store.getState().snapshot?.messages).toEqual([message]);
});

test("failed messages remain retryable and a retry returns them to pending", () => {
  const store = createRoomStore();
  store.getState().applySnapshot(snapshot);
  store.getState().queueChat({
    clientMessageId: "client-1",
    body: "Hello",
    displayName: "Ada",
    createdAt: 10,
  });
  store.getState().failChat("client-1");
  expect(store.getState().outbox).toMatchObject([
    { clientMessageId: "client-1", delivery: "FAILED", body: "Hello" },
  ]);

  store.getState().queueChat({
    clientMessageId: "client-1",
    body: "Hello",
    displayName: "Ada",
    createdAt: 10,
  });
  expect(store.getState().outbox).toEqual([
    expect.objectContaining({
      clientMessageId: "client-1",
      delivery: "PENDING",
    }),
  ]);
});

test("a reconnect snapshot removes persisted messages but keeps unsent ones", () => {
  const store = createRoomStore();
  store.getState().applySnapshot(snapshot);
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
});

test("messages from another participant do not reconcile this participant's outbox", () => {
  const store = createRoomStore();
  store.getState().applySnapshot(snapshot);
  store.getState().queueChat({
    clientMessageId: "shared-client-id",
    body: "My pending message",
    displayName: "Ada",
    createdAt: 10,
  });
  store.getState().failChat("shared-client-id");

  const otherParticipantMessage = authoritative({
    participantId: "283cac1d-78fe-4d42-9871-0ddb2332812c",
    clientMessageId: "shared-client-id",
    displayName: "Grace",
  });
  store.getState().applyChatMessage(otherParticipantMessage);
  expect(store.getState().outbox).toMatchObject([
    { clientMessageId: "shared-client-id", delivery: "FAILED" },
  ]);

  store.getState().applySnapshot({
    ...snapshot,
    messages: [otherParticipantMessage],
  });
  expect(store.getState().outbox).toMatchObject([
    { clientMessageId: "shared-client-id", delivery: "FAILED" },
  ]);
});
