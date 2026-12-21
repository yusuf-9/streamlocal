// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import RoomStoreContext from "../contexts/store.context";
import { createRoomStore } from "../store/room.store";
import RoomOverview from "./RoomOverview";
import type { VoiceView } from "../services/voice-connection";

const hostId = "183cac1d-78fe-4d42-9871-0ddb2332812c";
const guestId = "2c309fe6-1d2a-4f0d-8a8a-8d8f6a5b4c3d";
const roomId = "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41";

const baseSnapshot: RoomSnapshot = {
  room: {
    id: roomId,
    name: "Movie night",
    status: "ACTIVE",
    createdAt: 0,
    expiresAt: 86_400_000,
    hostParticipantId: hostId,
  },
  selfParticipantId: guestId,
  participants: [
    {
      id: hostId,
      displayName: "Ada",
      status: "CONNECTED",
      joinedAt: 0,
      disconnectedAt: null,
    },
    {
      id: guestId,
      displayName: "Lin",
      status: "CONNECTED",
      joinedAt: 1,
      disconnectedAt: null,
    },
  ],
  messages: [],
  video: null,
  upload: null,
  playback: { status: "IDLE", positionSeconds: 0, updatedAt: 0 },
  participantPlaybacks: [],
  voiceSessions: [],
};

function voiceView(overrides: Partial<VoiceView> = {}): VoiceView {
  return {
    status: "CONNECTED",
    capture: "available",
    captureIssue: null,
    muted: false,
    audioBlocked: false,
    subscriptionUnavailable: false,
    published: true,
    receivers: new Map(),
    creatingSession: false,
    speaking: new Set<string>(),
    ...overrides,
  };
}

function setup(snapshot: RoomSnapshot, view: VoiceView | null = voiceView()) {
  const store = createRoomStore();
  store.getState().applySnapshot(snapshot);
  const voice = {
    view,
    capture: vi.fn(),
    toggleMute: vi.fn(),
    retry: vi.fn(),
    enableAudio: vi.fn(),
  };
  render(
    <RoomStoreContext.Provider value={store}>
      <RoomOverview
        snapshot={snapshot}
        video={<div>Player</div>}
        upload={<div>Upload</div>}
        capacity={20}
        connected
        chatMaxLength={2_000}
        voice={voice}
        sendChat={vi.fn()}
      />
    </RoomStoreContext.Provider>,
  );
  return voice;
}

afterEach(cleanup);

test("explains temporary room lifecycle without repeating the empty-player prompt", () => {
  setup({ ...baseSnapshot, selfParticipantId: hostId });
  expect(
    screen.getByText(/The room closes automatically at the time shown/),
  ).toBeTruthy();
  expect(screen.queryByText(/You are hosting this room/)).toBeNull();
});

test("shows blocked audio recovery without repeating playback guidance", () => {
  const video = {
    id: "video",
    filename: "feature.mp4",
    fileSizeBytes: 100,
    durationSeconds: 120,
    width: 160,
    height: 90,
    frameRate: 25,
    videoCodec: "h264",
    audioCodec: "aac",
    hasSubtitles: false,
    availability: "FULLY_AVAILABLE" as const,
    availableDurationSeconds: 120,
    createdAt: 0,
  };
  const voice = setup(
    {
      ...baseSnapshot,
      video,
      playback: { status: "PLAYING", positionSeconds: 1, updatedAt: 0 },
    },
    voiceView({ audioBlocked: true }),
  );
  expect(screen.queryByText(/You are watching as a guest/)).toBeNull();
  expect(
    screen.getByText(
      "Your browser blocked room audio. Select Enable audio to hear other participants.",
    ),
  ).toBeTruthy();
  screen.getByRole("button", { name: "Enable audio" });
  expect(voice.enableAudio).not.toHaveBeenCalled();
});

test("states a clear fallback when voice fails", () => {
  setup(baseSnapshot, voiceView({ status: "FAILED" }));
  expect(
    screen.getByText(
      "Video and chat are still available while the voice connection is unavailable.",
    ),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "Retry voice" })).toBeTruthy();
});

test("shows publishing for the local microphone and subscribing for remote audio", () => {
  setup(
    {
      ...baseSnapshot,
      voiceSessions: [
        {
          participantId: hostId,
          status: "CONNECTED",
          micStatus: "UNMUTED",
          publicationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          updatedAt: 0,
        },
        {
          participantId: guestId,
          status: "CONNECTED",
          micStatus: "UNMUTED",
          publicationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          updatedAt: 0,
        },
      ],
    },
    voiceView({ published: false }),
  );
  expect(screen.getByText("Publishing")).toBeTruthy();
  expect(screen.getByText("Subscribing")).toBeTruthy();
});
