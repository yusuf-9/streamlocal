import { describe, expect, it } from "vitest";
import { currentPlayhead } from "./playback";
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
