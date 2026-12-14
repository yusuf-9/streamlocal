import { expect, test } from "vitest";
import { createRoomStore } from "./room.store";

test("room stores isolate state and clear their server projection", () => {
  const first = createRoomStore();
  const next = createRoomStore();
  const snapshot = {
    room: {
      id: "room",
      status: "ACTIVE" as const,
      createdAt: 0,
      expiresAt: 1,
      hostParticipantId: null,
    },
    selfParticipantId: "self",
    participants: [],
    messages: [],
    video: null,
    upload: null,
    playback: { status: "IDLE" as const, positionSeconds: 0, updatedAt: 0 },
    participantPlaybacks: [],
    voiceSessions: [],
  };
  first.getState().applySnapshot(snapshot);
  expect(first.getState().snapshot).toEqual(snapshot);
  expect(next.getState().snapshot).toBeNull();
  first.getState().reset();
  expect(first.getState().snapshot).toBeNull();
});
