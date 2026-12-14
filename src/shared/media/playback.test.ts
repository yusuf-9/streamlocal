import { describe, expect, it } from "vitest";
import {
  currentPlayhead,
  initialPosition,
  participantTime,
  localStatus,
} from "./playback";
import type { RoomPlayback } from "../contracts/domain";

describe("playback position", () => {
  it("advances a playing position from its last host command", () => {
    const playback: RoomPlayback = {
      status: "PLAYING",
      positionSeconds: 12,
      updatedAt: 1_000,
    };

    expect(currentPlayhead(playback, 3_500)).toBe(14.5);
  });

  it("keeps a paused position fixed", () => {
    const playback: RoomPlayback = {
      status: "PAUSED",
      positionSeconds: 12,
      updatedAt: 1_000,
    };

    expect(currentPlayhead(playback, 3_500)).toBe(12);
  });
});

it("starts ended snapshots paused at zero and limits playing anchors to the prefix", () => {
  expect(
    initialPosition(
      { status: "ENDED", positionSeconds: 60, updatedAt: 1 },
      5000,
      60,
    ),
  ).toBe(0);
  expect(
    initialPosition(
      { status: "PLAYING", positionSeconds: 59, updatedAt: 1 },
      5000,
      60,
    ),
  ).toBe(60);
});
it("freezes disconnected and buffering participants", () => {
  const report = {
    participantId: "participant",
    status: "PLAYING" as const,
    positionSeconds: 12,
    timestamp: 1000,
  };
  expect(participantTime(report, 4000, 60, true)).toBe(15);
  expect(participantTime(report, 4000, 60, false)).toBe(12);
  expect(
    participantTime({ ...report, status: "BUFFERING" }, 4000, 60, true),
  ).toBe(12);
});
it("distinguishes frontier stalls, manual pause and final end", () => {
  expect(localStatus(true, false, true, false)).toBe("BUFFERING");
  expect(localStatus(false, false, true, false)).toBe("PAUSED");
  expect(localStatus(true, false, true, true)).toBe("ENDED");
  expect(localStatus(true, true, false, true)).toBe("PLAYING");
});
