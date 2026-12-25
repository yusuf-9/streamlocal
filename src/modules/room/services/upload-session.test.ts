import FfmpegProcessor from "./ffmpeg-processor";
import * as reporting from "@/common/services/error-reporting";
import { MediaFailure } from "./media-failure";
import { expect, test, vi } from "vitest";
import type { PublicSettings } from "@/shared/config/settings";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import type { UploadStart } from "@/shared/contracts/upload";
import { UploadSession } from "./upload-session";

const roomId = "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41";
const selfId = "183cac1d-78fe-4d42-9871-0ddb2332812c";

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

const snapshot: RoomSnapshot = {
  room: {
    id: roomId,
    name: "Movie night",
    status: "ACTIVE",
    createdAt: 0,
    expiresAt: 90_000,
    hostParticipantId: selfId,
  },
  selfParticipantId: selfId,
  participants: [],
  messages: [],
  video: null,
  upload: null,
  playback: { status: "IDLE", positionSeconds: 0, updatedAt: 0 },
  participantPlaybacks: [],
  voiceSessions: [],
};

const start: UploadStart = {
  filename: "video.mp4",
  fileSizeBytes: 100,
  durationSeconds: 10,
  width: 160,
  height: 90,
  frameRate: 25,
  videoCodec: "h264",
  audioCodec: null,
  hasSubtitles: false,
  videoTrack: 0,
  audioTrack: null,
  subtitleTrack: null,
  startId: "2c309fe6-1d2a-4f0d-8a8a-8d8f6a5b4c3d",
};

test("reports the server error code when upload start is rejected", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const failed = vi.fn();
  try {
    const session = new UploadSession({
      file: new File(["x"], "video.mp4"),
      start,
      settings,
      snapshot: () => snapshot,
      send: async () => [null, "FORBIDDEN"],
      status: vi.fn(),
      failed,
    });
    session.resume();
    await vi.waitFor(() =>
      expect(failed).toHaveBeenCalledWith(
        "You do not have permission to do this.",
      ),
    );
    expect(warn).toHaveBeenCalledWith("Video upload failed.", "FORBIDDEN");
    session.dispose();
  } finally {
    warn.mockRestore();
  }
});

test("does not auto-report an expected application media failure", async () => {
  const report = vi.spyOn(reporting, "reportError");
  const failed = vi.fn();
  const video = {
    ...start,
    id: roomId,
    createdAt: 0,
    availability: "UNAVAILABLE" as const,
    availableDurationSeconds: 0,
  };
  const upload = {
    id: selfId,
    videoId: roomId,
    participantId: selfId,
    status: "UPLOADING" as const,
    uploadedSegments: 0,
    totalSegments: 1,
    createdAt: 0,
    updatedAt: 0,
    completedAt: null,
  };
  const load = vi
    .spyOn(FfmpegProcessor.prototype, "load")
    .mockRejectedValue(
      new MediaFailure("The processor does not support this file."),
    );
  const session = new UploadSession({
    file: new File(["x"], "video.mp4"),
    start,
    settings,
    snapshot: () => ({ ...snapshot, video, upload }),
    send: async (command) =>
      command.type === "upload.start"
        ? [
            {
              type: "upload.started",
              requestId: "start",
              payload: { video, upload, playback: snapshot.playback },
            },
            null,
          ]
        : [null, "UNAVAILABLE"],
    status: vi.fn(),
    failed,
  });
  try {
    session.resume();
    await vi.waitFor(() =>
      expect(failed).toHaveBeenCalledWith(
        "The processor does not support this file.",
      ),
    );
    expect(report).not.toHaveBeenCalled();
  } finally {
    session.dispose();
    load.mockRestore();
  }
});

test("reports an unexpected failure without exposing its details", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const failed = vi.fn();
  try {
    const session = new UploadSession({
      file: new File(["x"], "video.mp4"),
      start,
      settings,
      snapshot: () => snapshot,
      send: async () => {
        throw "private detail";
      },
      status: vi.fn(),
      failed,
    });
    session.resume();
    await vi.waitFor(() =>
      expect(failed).toHaveBeenCalledWith(
        "Video preparation failed. Try again.",
      ),
    );
    expect(error).toHaveBeenCalledWith(
      "Video upload failed with an unexpected value.",
    );
    session.dispose();
  } finally {
    error.mockRestore();
  }
});

test.each([new Error("private report error"), "private primitive"])(
  "keeps the processor failure when interruption reporting throws (%#)",
  async (reason) => {
    const failed = vi.fn();
    const video = {
      ...start,
      id: roomId,
      createdAt: 0,
      availability: "UNAVAILABLE" as const,
      availableDurationSeconds: 0,
    };
    const upload = {
      id: selfId,
      videoId: roomId,
      participantId: selfId,
      status: "UPLOADING" as const,
      uploadedSegments: 0,
      totalSegments: 1,
      createdAt: 0,
      updatedAt: 0,
      completedAt: null,
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const load = vi
      .spyOn(FfmpegProcessor.prototype, "load")
      .mockRejectedValue(new TypeError("private load failure"));
    const session = new UploadSession({
      file: new File(["x"], "video.mp4"),
      settings,
      start,
      status: vi.fn(),
      failed,
      snapshot: () => ({ ...snapshot, video, upload }),
      send: async (command) => {
        if (command.type === "upload.start")
          return [
            {
              type: "upload.started",
              requestId: "start",
              payload: { video, upload, playback: snapshot.playback },
            },
            null,
          ];
        throw reason;
      },
    });
    try {
      session.resume();
      await vi.waitFor(() =>
        expect(failed).toHaveBeenCalledWith(
          "The video processor could not start. Try again.",
        ),
      );
      expect(warn).toHaveBeenCalledWith(
        reason instanceof Error
          ? "Upload interruption report failed."
          : "Unexpected interruption report failure.",
      );
    } finally {
      session.dispose();
      load.mockRestore();
      warn.mockRestore();
    }
  },
);
