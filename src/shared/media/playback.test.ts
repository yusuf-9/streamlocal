import { describe, expect, it } from "vitest";
import { syncPlayback } from "./playback";
import type { RoomPlayback } from "../rest/video";

const playing = (positionSeconds: number): RoomPlayback => ({
  status: "playing",
  positionSeconds,
  updatedAt: 0,
  version: 1,
});

describe("shared playback sync", () => {
  it("holds a stalled viewer without pausing the room", () => {
    expect(
      syncPlayback({
        localPositionSeconds: 10,
        localPaused: true,
        stalled: true,
        wasStalled: false,
        playback: playing(12),
        now: 0,
      }),
    ).toEqual({ type: "hold" });
  });

  it("jumps a recovered viewer to the host playhead", () => {
    expect(
      syncPlayback({
        localPositionSeconds: 10,
        localPaused: true,
        stalled: false,
        wasStalled: true,
        playback: playing(40),
        now: 0,
      }),
    ).toEqual({ type: "seek", positionSeconds: 40 });
  });

  it("nudges a small drift and seeks a large one", () => {
    expect(
      syncPlayback({
        localPositionSeconds: 10,
        localPaused: false,
        stalled: false,
        wasStalled: false,
        playback: playing(12),
        now: 0,
      }).type,
    ).toBe("nudge");
    expect(
      syncPlayback({
        localPositionSeconds: 10,
        localPaused: false,
        stalled: false,
        wasStalled: false,
        playback: playing(20),
        now: 0,
      }),
    ).toEqual({ type: "seek", positionSeconds: 20 });
  });
});
