import { describe, expect, it } from "vitest";
import { transitionPlayback, type StoredMediaFile } from "./video-playback";

const limits = {
  startBufferSeconds: 120,
  lowWatermarkSeconds: 25,
  resumeBufferSeconds: 120,
};

const idle = {
  status: "idle" as const,
  positionSeconds: 0,
  updatedAt: 0,
  version: 0,
};

function files(
  uploadedSeconds: number[],
  pendingSeconds: number[] = [],
): StoredMediaFile[] {
  return [
    {
      name: "init.mp4",
      duration: 0,
      contentType: "video/mp4",
      uploaded: true,
    },
    ...[...uploadedSeconds, ...pendingSeconds].map((duration, index) => ({
      name: `seg_${String(index).padStart(3, "0")}.m4s`,
      duration,
      contentType: "video/iso.segment",
      uploaded: index < uploadedSeconds.length,
    })),
  ];
}

describe("upload buffer playback", () => {
  it("does not start before the startup buffer", () => {
    const transition = transitionPlayback({
      playback: idle,
      playbackStarted: false,
      files: files([60], [60]),
      status: "uploading",
      now: 1_000,
      limits,
    });
    expect(transition.kind).toBe("none");
  });

  it("starts at zero once the startup buffer is uploaded", () => {
    const transition = transitionPlayback({
      playback: idle,
      playbackStarted: false,
      files: files([60, 60]),
      status: "uploading",
      now: 1_000,
      limits,
    });
    expect(transition.kind).toBe("start");
    expect(transition.playback).toMatchObject({
      status: "playing",
      positionSeconds: 0,
    });
  });

  it("starts a short file when every segment is uploaded", () => {
    const transition = transitionPlayback({
      playback: idle,
      playbackStarted: false,
      files: files([30]),
      status: "uploading",
      now: 1_000,
      limits,
    });
    expect(transition.kind).toBe("start");
  });

  it("waits when headroom drops and resumes after the buffer refills", () => {
    const playing = {
      status: "playing" as const,
      positionSeconds: 0,
      updatedAt: 0,
      version: 1,
    };
    const waiting = transitionPlayback({
      playback: playing,
      playbackStarted: true,
      files: files([60, 60], [120]),
      status: "uploading",
      now: 100_000,
      limits,
    });
    expect(waiting.kind).toBe("wait");
    expect(waiting.playback.status).toBe("waiting-for-upload");

    const resumed = transitionPlayback({
      playback: waiting.playback,
      playbackStarted: true,
      files: files([60, 60, 120]),
      status: "uploading",
      now: 101_000,
      limits,
    });
    expect(resumed.kind).toBe("resume");
  });
});
