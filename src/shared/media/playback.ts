import type { RoomPlayback } from "../rest/video";

/** Live playhead from the last authoritative anchor. */
export function currentPlayhead(playback: RoomPlayback, now: number): number {
  if (playback.status !== "playing") return playback.positionSeconds;
  return (
    playback.positionSeconds + Math.max(0, now - playback.updatedAt) / 1000
  );
}

export const SMALL_DRIFT_SECONDS = 3;

export type PlaybackSync =
  | { type: "none" }
  | { type: "hold" }
  | { type: "pause" }
  | { type: "play"; positionSeconds: number }
  | { type: "nudge"; positionSeconds: number }
  | { type: "seek"; positionSeconds: number };

/**
 * Local player follow-up for a shared playhead. A stall never pauses the room.
 * Small drift is a quiet correction. Larger drift jumps to the host position.
 */
export function syncPlayback(input: {
  localPositionSeconds: number;
  localPaused: boolean;
  stalled: boolean;
  wasStalled: boolean;
  playback: RoomPlayback;
  now: number;
}): PlaybackSync {
  if (input.stalled) return { type: "hold" };
  const host = currentPlayhead(input.playback, input.now);
  if (input.wasStalled) return { type: "seek", positionSeconds: host };
  if (
    input.playback.status === "paused" ||
    input.playback.status === "waiting-for-upload" ||
    input.playback.status === "idle"
  ) {
    return { type: "pause" };
  }
  const drift = input.localPositionSeconds - host;
  if (input.localPaused) return { type: "play", positionSeconds: host };
  if (Math.abs(drift) >= SMALL_DRIFT_SECONDS) {
    return { type: "seek", positionSeconds: host };
  }
  if (Math.abs(drift) > 0.25) {
    return { type: "nudge", positionSeconds: host };
  }
  return { type: "none" };
}
