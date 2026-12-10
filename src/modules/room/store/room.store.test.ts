import { describe, expect, it } from "vitest";
import createRoomStore from "./room.store";
import type { Participant, RoomSnapshot } from "@/shared/rest";
import type { ChatMessage } from "@/shared/rest/types";

const host: Participant = {
  id: "11111111-1111-4111-8111-111111111111",
  displayName: "Host",
  role: "host",
  presence: "active",
  microphoneAvailable: true,
};

const viewer: Participant = {
  id: "22222222-2222-4222-8222-222222222222",
  displayName: "Viewer",
  role: "viewer",
  presence: "active",
  microphoneAvailable: false,
};

const snapshot: RoomSnapshot = {
  roomId: "33333333-3333-4333-8333-333333333333",
  maxParticipants: 12,
  createdAt: 100,
  expiresAt: 200,
  hostParticipantId: host.id,
  participants: [host, viewer],
  selfParticipantId: viewer.id,
};

describe("room store", () => {
  it("applies participant joins, updates, and leaves", () => {
    const store = createRoomStore(() => 0);
    store.getState().setSnapshot(snapshot);

    const joined: Participant = {
      ...viewer,
      id: "44444444-4444-4444-8444-444444444444",
      displayName: "Late",
    };
    store.getState().applyParticipant("participant:joined", joined);
    expect(store.getState().snapshot?.participants).toHaveLength(3);

    store.getState().applyParticipant("participant:updated", {
      ...joined,
      presence: "reconnecting",
    });
    expect(
      store
        .getState()
        .snapshot?.participants.find((person) => person.id === joined.id)
        ?.presence,
    ).toBe("reconnecting");

    store.getState().applyParticipant("participant:left", joined);
    expect(store.getState().snapshot?.participants).toHaveLength(2);
  });

  it("moves the host pointer when a new host is promoted", () => {
    const store = createRoomStore(() => 0);
    store.getState().setSnapshot(snapshot);

    store.getState().applyParticipant("participant:updated", {
      ...viewer,
      role: "host",
    });

    expect(store.getState().snapshot?.hostParticipantId).toBe(viewer.id);
  });

  it("ends and resets a session", () => {
    const store = createRoomStore(() => 0);
    store.getState().setSnapshot(snapshot);

    store.getState().endSession();
    expect(store.getState().snapshot).toBeNull();
    expect(store.getState().sessionEnded).toBe(true);

    store.getState().reset();
    expect(store.getState().sessionEnded).toBe(false);
  });

  it("reconciles optimistic chat and live history without duplicates", () => {
    const store = createRoomStore(() => 0);
    const clientMessageId = "55555555-5555-4555-8555-555555555555";
    const canonical: ChatMessage = {
      id: "66666666-6666-4666-8666-666666666666",
      participantId: viewer.id,
      displayName: viewer.displayName,
      text: "hello",
      createdAt: 100,
    };
    store
      .getState()
      .addPendingChat(clientMessageId, "hello", viewer.id, viewer.displayName);
    store.getState().applyChatMessage(canonical, clientMessageId);
    store.getState().applyChatMessage(canonical);
    store.getState().setChatPage([canonical], null);

    expect(store.getState().chatMessages).toHaveLength(1);
    expect(store.getState().chatMessages[0]).toMatchObject({
      message: canonical,
    });
  });

  it("stamps a pending message with the injected clock", () => {
    const store = createRoomStore(() => 42);
    store
      .getState()
      .addPendingChat(
        "55555555-5555-4555-8555-555555555555",
        "hello",
        viewer.id,
        viewer.displayName,
      );

    expect(store.getState().chatMessages[0].message.createdAt).toBe(42);
  });
});
