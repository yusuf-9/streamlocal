import type { RoomPlayback } from "../contracts/domain";

/** Live playhead from the last authoritative anchor. */
export function currentPlayhead(playback: RoomPlayback, now: number): number {
  if (playback.status !== "PLAYING") return playback.positionSeconds;
  return (
    playback.positionSeconds + Math.max(0, now - playback.updatedAt) / 1000
  );
}
