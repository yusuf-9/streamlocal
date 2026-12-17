// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { PublicSettings } from "@/shared/config/settings";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import RoomStoreContext from "../contexts/store.context";
import { createRoomStore } from "../store/room.store";
import VideoUpload from "./VideoUpload";

const hostId = "183cac1d-78fe-4d42-9871-0ddb2332812c";
const guestId = "2c309fe6-1d2a-4f0d-8a8a-8d8f6a5b4c3d";

const settings: PublicSettings = {
  turnstileSiteKey: null,
  maxParticipants: 20,
  roomTtlSeconds: 86400,
  reconnectGraceSeconds: 120,
  chatMaxLength: 2000,
  requestTimeoutMs: 15000,
  maxUploadBytes: 2_000_000_000,
  initialBufferSeconds: 60,
  segmentDurationSeconds: 6,
  uploadConcurrency: 4,
  uploadMaxRetries: 3,
  playbackReportIntervalSeconds: 5,
  maxVoiceRecoveryAttempts: 3,
  voiceRecoveryIntervalMs: 2000,
  activitySampleIntervalMs: 100,
  activityHoldDurationMs: 300,
  activityRmsThreshold: 0.02,
};

function snapshot(selfParticipantId: string): RoomSnapshot {
  return {
    room: {
      id: "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41",
      status: "ACTIVE",
      createdAt: 0,
      expiresAt: 86_400_000,
      hostParticipantId: hostId,
    },
    selfParticipantId,
    participants: [],
    messages: [],
    video: null,
    upload: null,
    playback: { status: "IDLE", positionSeconds: 0, updatedAt: 0 },
    participantPlaybacks: [],
    voiceSessions: [],
  };
}

function renderUpload(selfParticipantId: string) {
  const store = createRoomStore();
  store.getState().applySnapshot(snapshot(selfParticipantId));
  render(
    <RoomStoreContext.Provider value={store}>
      <VideoUpload connected settings={settings} send={vi.fn()} />
    </RoomStoreContext.Provider>,
  );
}

afterEach(cleanup);

test("invites the host to upload a video inside the empty player card", () => {
  renderUpload(hostId);
  expect(
    screen.getByRole("heading", { name: "Upload a video to stream" }),
  ).toBeTruthy();
  expect(
    screen.getByText("Upload a video file from your device to stream it here."),
  ).toBeTruthy();
  expect(screen.getByLabelText(/Choose video/)).toBeTruthy();
});

test("tells guests the host has not chosen a file yet", () => {
  renderUpload(guestId);
  expect(
    screen.getByRole("heading", { name: "Waiting for the host’s video" }),
  ).toBeTruthy();
  expect(
    screen.getByText("The host has not chosen a file to stream yet."),
  ).toBeTruthy();
  expect(screen.queryByLabelText(/Choose video/)).toBeNull();
});
