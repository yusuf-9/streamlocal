import type { RoomPlayback, ParticipantPlayback } from "../contracts/domain";

/** Live playhead from the last authoritative anchor. */
export function currentPlayhead(playback: RoomPlayback, now: number): number {
  if (playback.status !== "PLAYING") return playback.positionSeconds;
  return (
    playback.positionSeconds + Math.max(0, now - playback.updatedAt) / 1000
  );
}

/**
 * Ended snapshots allow a late viewer to start a new local replay.
 */
export function initialPosition(
  playback: RoomPlayback,
  now: number,
  limit: number,
) {
  return playback.status === "ENDED"
    ? 0
    : Math.min(limit, currentPlayhead(playback, now));
}

/**
 * Disconnected participants retain their last observed sample.
 */
export function participantTime(
  report: ParticipantPlayback,
  now: number,
  limit: number,
  connected: boolean,
) {
  const elapsed =
    connected && report.status === "PLAYING"
      ? Math.max(0, now - report.timestamp) / 1000
      : 0;
  return Math.min(limit, report.positionSeconds + elapsed);
}

/**
 * An incomplete playlist running out of data is a stall, never a room end.
 */
export function localStatus(
  wantsPlay: boolean,
  ready: boolean,
  ended: boolean,
  complete: boolean,
) {
  if (ended && complete) return "ENDED";
  if (!wantsPlay) return "PAUSED";
  return ready && !ended ? "PLAYING" : "BUFFERING";
}

/**
 * Formats the entire uploaded timeline without wrapping after an hour.
 */
export function videoTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    (minutes >= 60 ? Math.floor(minutes / 60) + ":" : "") +
    pad(minutes % 60) +
    ":" +
    pad(Math.floor(seconds % 60))
  );
}
