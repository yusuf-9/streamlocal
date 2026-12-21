// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { PublicSettings } from "@/shared/config/settings";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import type { RoomConnection } from "../services/room-connection";
import RoomStoreContext from "../contexts/store.context";
import { createRoomStore } from "../store/room.store";
import VideoUpload from "./VideoUpload";

const hostId = "183cac1d-78fe-4d42-9871-0ddb2332812c";
const guestId = "2c309fe6-1d2a-4f0d-8a8a-8d8f6a5b4c3d";
const videoId = "3e4f5a6b-7c8d-4e9f-a0b1-c2d3e4f5a6b7";

const processors = vi.hoisted(
  () =>
    [] as Array<{
      load: ReturnType<typeof vi.fn>;
      probe: ReturnType<typeof vi.fn>;
      terminate: ReturnType<typeof vi.fn>;
    }>,
);
const jobs = vi.hoisted(
  () =>
    [] as Array<{
      resume: ReturnType<typeof vi.fn>;
      connection: ReturnType<typeof vi.fn>;
      dispose: ReturnType<typeof vi.fn>;
      failed: (message: string) => void;
    }>,
);

vi.mock("../services/ffmpeg-processor", () => ({
  default: class {
    load = vi.fn(async () => undefined);
    probe = vi.fn(async () => [
      "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from '/probe/movie.mp4':",
      "  Duration: 00:00:10.00, start: 0.000000, bitrate: 100 kb/s",
      "  Stream #0:0[0x1](und): Video: h264 (High), yuv420p, 160x90, 25 fps",
      "  Stream #0:1[0x2](eng): Audio: aac (LC), 48000 Hz",
      "  Stream #0:2[0x3](eng): Subtitle: subrip",
    ]);
    terminate = vi.fn();
    constructor() {
      processors.push(this);
    }
  },
}));

vi.mock("../services/upload-session", () => ({
  UploadSession: class {
    resume = vi.fn();
    connection = vi.fn();
    dispose = vi.fn();
    failed: (message: string) => void;
    constructor(options: { failed: (message: string) => void }) {
      this.failed = options.failed;
      jobs.push(this);
    }
  },
}));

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

function snapshot(
  selfParticipantId: string,
  overrides: Partial<RoomSnapshot> = {},
): RoomSnapshot {
  return {
    room: {
      id: "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41",
      name: "Movie night",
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
    ...overrides,
  };
}

function renderUpload(
  selfParticipantId: string,
  options: {
    snapshot?: RoomSnapshot;
    send?: RoomConnection["sendUpload"];
    connected?: boolean;
  } = {},
) {
  const store = createRoomStore();
  store
    .getState()
    .applySnapshot(options.snapshot ?? snapshot(selfParticipantId));
  const send =
    options.send ??
    vi.fn<RoomConnection["sendUpload"]>(async () => [null, "UNAVAILABLE"]);
  const result = render(
    <RoomStoreContext.Provider value={store}>
      <VideoUpload
        connected={options.connected ?? true}
        settings={settings}
        send={send}
      />
    </RoomStoreContext.Provider>,
  );
  return { ...result, store, send };
}

async function chooseFile(file: File) {
  fireEvent.change(screen.getByLabelText(/Choose video/), {
    target: { files: [file] },
  });
}

afterEach(() => {
  cleanup();
  processors.length = 0;
  jobs.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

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

test("rejects an oversized file before probing", async () => {
  renderUpload(hostId);
  const file = new File(["x"], "huge.mp4");
  Object.defineProperty(file, "size", { value: settings.maxUploadBytes + 1 });

  await chooseFile(file);

  expect(processors).toHaveLength(0);
  expect(
    await screen.findByText(
      `This file is ${settings.maxUploadBytes + 1} bytes. The limit is ${settings.maxUploadBytes} bytes.`,
    ),
  ).toBeTruthy();
});

test("shows accepted track choices after inspection", async () => {
  renderUpload(hostId);
  await chooseFile(new File(["x"], "movie.mp4"));

  expect(await screen.findByText("movie.mp4")).toBeTruthy();
  expect(screen.getByLabelText("video track")).toHaveProperty("value", "0");
  expect(screen.getByLabelText("audio track")).toHaveProperty("value", "1");
  expect(screen.getByLabelText("subtitle track")).toHaveProperty("value", "");
});

test("starts an upload and offers retry after interruption", async () => {
  vi.stubGlobal("MediaSource", { isTypeSupported: () => true });
  renderUpload(hostId);
  await chooseFile(new File(["x"], "movie.mp4"));
  fireEvent.click(await screen.findByRole("button", { name: "Start upload" }));

  expect(jobs).toHaveLength(1);
  expect(jobs[0].resume).toHaveBeenCalledOnce();
  expect(screen.getByText("Starting upload…")).toBeTruthy();

  jobs[0].failed("Upload interrupted. Retry or discard this video.");
  expect(
    await screen.findByText("Upload interrupted. Retry or discard this video."),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Retry upload" }));
  expect(jobs[0].resume).toHaveBeenCalledTimes(2);
});

function uploadSnapshot(processing: boolean) {
  return snapshot(hostId, {
    video: {
      id: videoId,
      filename: "movie.mp4",
      fileSizeBytes: 100,
      durationSeconds: 10,
      width: 160,
      height: 90,
      frameRate: 25,
      videoCodec: "h264",
      audioCodec: "aac",
      hasSubtitles: false,
      availability: processing ? "UNAVAILABLE" : "PARTIALLY_AVAILABLE",
      availableDurationSeconds: processing ? 0 : 4,
      createdAt: 0,
    },
    upload: {
      id: "4f5a6b7c-8d9e-4f0a-b1c2-d3e4f5a6b7c8",
      videoId,
      participantId: hostId,
      status: processing ? "PROCESSING" : "UPLOADING",
      uploadedSegments: processing ? 0 : 1,
      totalSegments: processing ? null : 2,
      createdAt: 0,
      updatedAt: 0,
      completedAt: null,
    },
  });
}

test("offers cancellation instead of discard while FFmpeg prepares the video", async () => {
  const { store } = renderUpload(hostId, { snapshot: uploadSnapshot(true) });
  expect(
    screen.getByRole("button", { name: "Cancel processing" }),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Discard upload" })).toBeNull();
  expect(
    screen
      .getByRole("progressbar", { name: "Video processing" })
      .hasAttribute("value"),
  ).toBe(false);
  store.getState().applySnapshot(uploadSnapshot(false));
  expect(
    await screen.findByRole("button", { name: "Discard upload" }),
  ).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "Cancel processing" }),
  ).toBeNull();
  expect(
    screen.getByRole("progressbar", { name: "Video upload" }),
  ).toHaveProperty("value", 0.5);
});

test("confirms discard before stopping the active job", async () => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
  };
  vi.stubGlobal("MediaSource", { isTypeSupported: () => true });
  const send = vi.fn<RoomConnection["sendUpload"]>(async () => [
    null,
    "UNAVAILABLE",
  ]);
  const { store } = renderUpload(hostId, { send });
  await chooseFile(new File(["x"], "movie.mp4"));
  fireEvent.click(await screen.findByRole("button", { name: "Start upload" }));
  store.getState().applySnapshot(uploadSnapshot(false));

  fireEvent.click(
    await screen.findByRole("button", { name: "Discard upload" }),
  );
  expect(screen.getByRole("dialog")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Keep video" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(jobs[0].dispose).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Discard upload" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm discard" }));
  await waitFor(() => expect(jobs[0].dispose).toHaveBeenCalled());
  expect(send).toHaveBeenCalledWith({
    type: "upload.discard",
    payload: { videoId },
  });
});

test("clears host upload controls after role loss", async () => {
  const { store } = renderUpload(hostId);
  await chooseFile(new File(["x"], "movie.mp4"));
  expect(await screen.findByText("movie.mp4")).toBeTruthy();

  store.getState().applySnapshot(snapshot(guestId));

  expect(
    await screen.findByRole("heading", {
      name: "Waiting for the host’s video",
    }),
  ).toBeTruthy();
  expect(screen.queryByLabelText(/Choose video/)).toBeNull();
  expect(screen.queryByText("movie.mp4")).toBeNull();
});

test("terminates inspection work when the card unmounts", async () => {
  const { unmount } = renderUpload(hostId);
  await chooseFile(new File(["x"], "movie.mp4"));
  expect(await screen.findByText("movie.mp4")).toBeTruthy();
  const processor = processors[0];

  unmount();

  expect(processor.terminate).toHaveBeenCalled();
});
