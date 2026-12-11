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
  audioSessionId: null,
  microphoneMuted: false,
  isSpeaking: false,
};

const viewer: Participant = {
  id: "22222222-2222-4222-8222-222222222222",
  displayName: "Viewer",
  role: "viewer",
  presence: "active",
  microphoneAvailable: false,
  audioSessionId: null,
  microphoneMuted: true,
  isSpeaking: false,
};

const snapshot: RoomSnapshot = {
  roomId: "33333333-3333-4333-8333-333333333333",
  maxParticipants: 12,
  createdAt: 100,
  expiresAt: 200,
  hostParticipantId: host.id,
  participants: [host, viewer],
  selfParticipantId: viewer.id,
  video: null,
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

  it("keeps loaded history when live messages arrive without a client id", () => {
    const store = createRoomStore(() => 0);
    const history: ChatMessage = {
      id: "77777777-7777-4777-8777-777777777777",
      participantId: host.id,
      displayName: host.displayName,
      text: "earlier",
      createdAt: 50,
    };
    const firstLive: ChatMessage = {
      id: "88888888-8888-4888-8888-888888888888",
      participantId: viewer.id,
      displayName: viewer.displayName,
      text: "one",
      createdAt: 60,
    };
    const secondLive: ChatMessage = {
      id: "99999999-9999-4999-8999-999999999999",
      participantId: host.id,
      displayName: host.displayName,
      text: "two",
      createdAt: 70,
    };

    store.getState().setChatPage([history], "history-cursor");
    store.getState().applyChatMessage(firstLive);
    store.getState().applyChatMessage(secondLive);

    expect(
      store.getState().chatMessages.map((item) => item.message.id),
    ).toEqual([history.id, firstLive.id, secondLive.id]);
  });

  it("does not move the chat cursor backward when older rows are already loaded", () => {
    const store = createRoomStore(() => 0);
    const newer: ChatMessage = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      participantId: host.id,
      displayName: host.displayName,
      text: "newer",
      createdAt: 80,
    };
    const older: ChatMessage = {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      participantId: viewer.id,
      displayName: viewer.displayName,
      text: "older",
      createdAt: 10,
    };

    store.getState().setChatPage([newer], "latest-page");
    store.getState().setChatPage([older], "older-page");
    store.getState().setChatPage([newer], "latest-page");

    expect(store.getState().chatCursor).toBe("older-page");
    expect(
      store.getState().chatMessages.map((item) => item.message.id),
    ).toEqual([older.id, newer.id]);
  });

  it("records a chat history failure and clears it when a page loads", () => {
    const store = createRoomStore(() => 0);
    store.getState().setChatHistoryError("HISTORY_UNAVAILABLE");
    expect(store.getState().chatHistoryError).toBe("HISTORY_UNAVAILABLE");

    store.getState().setChatPage(
      [
        {
          id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          participantId: host.id,
          displayName: host.displayName,
          text: "kept",
          createdAt: 1,
        },
      ],
      null,
    );
    expect(store.getState().chatHistoryError).toBeNull();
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
