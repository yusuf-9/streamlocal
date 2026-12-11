import type { RoomPlayback } from "../../../src/shared/rest/video";
import { currentPlayhead } from "../../../src/shared/media/playback";

export interface StoredMediaFile {
  name: string;
  duration: number;
  contentType: string;
  uploaded: boolean;
}

export interface BufferLimits {
  startBufferSeconds: number;
  lowWatermarkSeconds: number;
  resumeBufferSeconds: number;
}

export function segmentFiles(files: StoredMediaFile[]): StoredMediaFile[] {
  return files
    .filter((file) => file.name.startsWith("seg_"))
    .sort((left, right) => left.name.localeCompare(right.name));
}

export function uploadedThroughSeconds(files: StoredMediaFile[]): number {
  let total = 0;
  for (const segment of segmentFiles(files)) {
    if (!segment.uploaded) break;
    total += segment.duration;
  }
  return total;
}

export function durationSeconds(files: StoredMediaFile[]): number {
  return segmentFiles(files).reduce((total, file) => total + file.duration, 0);
}

export function allSegmentsUploaded(files: StoredMediaFile[]): boolean {
  const segments = segmentFiles(files);
  return segments.length > 0 && segments.every((segment) => segment.uploaded);
}

export function currentPosition(playback: RoomPlayback, now: number): number {
  return currentPlayhead(playback, now);
}

export interface PlaybackTransition {
  playback: RoomPlayback;
  kind: "start" | "wait" | "resume" | "none";
}

/**
 * Starts playback at the startup buffer, pauses the room when the upload
 * headroom falls below the low watermark, and resumes when the buffer refills
 * or the file is fully uploaded.
 */
export function transitionPlayback(input: {
  playback: RoomPlayback;
  playbackStarted: boolean;
  files: StoredMediaFile[];
  status: "uploading" | "complete";
  now: number;
  limits: BufferLimits;
}): PlaybackTransition {
  const uploaded = uploadedThroughSeconds(input.files);
  const finished =
    input.status === "complete" || allSegmentsUploaded(input.files);
  const position = currentPosition(input.playback, input.now);

  if (!input.playbackStarted) {
    const ready =
      uploaded > 0 && (uploaded >= input.limits.startBufferSeconds || finished);
    if (!ready) return { playback: input.playback, kind: "none" };
    return {
      kind: "start",
      playback: {
        status: "playing",
        positionSeconds: 0,
        updatedAt: input.now,
        version: input.playback.version + 1,
      },
    };
  }

  if (
    input.playback.status === "playing" &&
    !finished &&
    uploaded - position < input.limits.lowWatermarkSeconds
  ) {
    return {
      kind: "wait",
      playback: {
        status: "waiting-for-upload",
        positionSeconds: position,
        updatedAt: input.now,
        version: input.playback.version + 1,
      },
    };
  }

  if (input.playback.status === "waiting-for-upload") {
    const headroom = uploaded - input.playback.positionSeconds;
    if (finished || headroom >= input.limits.resumeBufferSeconds) {
      return {
        kind: "resume",
        playback: {
          status: "playing",
          positionSeconds: input.playback.positionSeconds,
          updatedAt: input.now,
          version: input.playback.version + 1,
        },
      };
    }
  }

  return { playback: input.playback, kind: "none" };
}

export function watermarkDeadline(input: {
  playback: RoomPlayback;
  files: StoredMediaFile[];
  status: "uploading" | "complete";
  now: number;
  lowWatermarkSeconds: number;
  hostDisconnectedDeadline: number | null;
}): number[] {
  const deadlines = input.hostDisconnectedDeadline
    ? [input.hostDisconnectedDeadline]
    : [];
  if (
    input.playback.status !== "playing" ||
    input.status === "complete" ||
    allSegmentsUploaded(input.files)
  ) {
    return deadlines;
  }
  const headroom =
    uploadedThroughSeconds(input.files) -
    currentPosition(input.playback, input.now);
  const remaining = headroom - input.lowWatermarkSeconds;
  deadlines.push(input.now + Math.max(0, remaining) * 1000);
  return deadlines;
}
