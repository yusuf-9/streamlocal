import type {
  CreateVideoRequest,
  CreateVideoResponse,
  ResumeVideoResponse,
} from "@/shared/rest";
import { buildRemotePlaylist } from "@/shared/media/playlist";
import { stableMediaPath } from "@/shared/media/names";

const PUT_ATTEMPTS = 3;

export interface SegmentedFile {
  name: string;
  duration: number;
  body: Blob;
}

export interface SegmentedMedia {
  originalName: string;
  inputSizeBytes: number;
  fingerprint: string;
  selectedVideoStream: number;
  selectedAudioStream: number;
  selectedSubtitleStream: number | null;
  files: SegmentedFile[];
}

export interface UploadPorts {
  create: (body: CreateVideoRequest) => Promise<CreateVideoResponse>;
  resume?: (
    videoId: string,
    fingerprint: string,
  ) => Promise<ResumeVideoResponse>;
  progress: (videoId: string, playlist: string) => Promise<void>;
  complete: (videoId: string, playlist: string) => Promise<void>;
  put: (url: string, body: Blob, contentType: string) => Promise<void>;
}

export interface UploadProgress {
  videoId: string;
  currentFile: string;
  uploadedThroughSeconds: number;
  bytesPerSecond: number;
  retries: number;
  playbackReady: boolean;
}

export interface UploadFailure {
  code: "UPLOAD_FAILED" | "PLAYLIST_FAILED";
  message: string;
  videoId: string | null;
}

export function uploadIsSlow(
  bytesPerSecond: number,
  inputSizeBytes: number,
  durationSeconds: number,
): boolean {
  if (bytesPerSecond <= 0 || durationSeconds <= 0) return false;
  return bytesPerSecond < inputSizeBytes / durationSeconds;
}

/**
 * One signed-URL response for the whole file, then one PUT at a time.
 * The live playlist is posted after each object once init and a segment exist.
 */
export async function uploadSegmentedVideo(input: {
  media: SegmentedMedia;
  startupBufferSeconds: number;
  roomId?: string;
  resumeVideoId?: string | null;
  ports: UploadPorts;
  now: () => number;
  onProgress: (progress: UploadProgress) => void;
}): Promise<{ videoId: string; livePlaylistUrl: string } | UploadFailure> {
  const ordered = orderFiles(input.media.files);
  const entries = ordered.filter((file) => file.name.startsWith("seg_"));
  const uploaded = new Map<string, { playbackUrl: string }>();
  let videoId: string;
  let livePlaylistUrl: string;
  let uploadFiles: SegmentedFile[];
  let targets: CreateVideoResponse["files"];

  if (input.resumeVideoId && input.ports.resume) {
    if (!input.roomId) {
      return {
        code: "UPLOAD_FAILED",
        message: "Resume needs the room id to rebuild stable playback paths.",
        videoId: input.resumeVideoId,
      };
    }
    let resumed: ResumeVideoResponse;
    try {
      resumed = await input.ports.resume(
        input.resumeVideoId,
        input.media.fingerprint,
      );
    } catch (error) {
      return {
        code: "UPLOAD_FAILED",
        message:
          error instanceof Error ? error.message : "Upload could not resume.",
        videoId: input.resumeVideoId,
      };
    }
    videoId = resumed.videoId;
    livePlaylistUrl = resumed.livePlaylistUrl;
    const missing = new Set(resumed.missing.map((file) => file.name));
    for (const file of ordered) {
      if (!missing.has(file.name)) {
        uploaded.set(file.name, {
          playbackUrl: stableMediaPath(input.roomId, videoId, file.name),
        });
      }
    }
    uploadFiles = ordered.filter((file) => missing.has(file.name));
    targets = resumed.missing;
  } else {
    let created: CreateVideoResponse;
    try {
      created = await input.ports.create({
        version: 1,
        originalName: input.media.originalName,
        inputSizeBytes: input.media.inputSizeBytes,
        fingerprint: input.media.fingerprint,
        selectedVideoStream: input.media.selectedVideoStream,
        selectedAudioStream: input.media.selectedAudioStream,
        selectedSubtitleStream: input.media.selectedSubtitleStream,
        files: ordered.map((file) => ({
          name: file.name,
          duration: file.duration,
        })),
      });
    } catch (error) {
      return {
        code: "UPLOAD_FAILED",
        message:
          error instanceof Error ? error.message : "Upload could not start.",
        videoId: null,
      };
    }
    videoId = created.videoId;
    livePlaylistUrl = created.livePlaylistUrl;
    uploadFiles = ordered;
    targets = created.files;
  }

  const startedAt = input.now();
  let uploadedBytes = 0;
  let retries = 0;
  let playbackReady = false;
  let uploadedThroughSeconds = contiguousDuration(entries, uploaded);

  for (const file of uploadFiles) {
    const target = targets.find((item) => item.name === file.name);
    if (!target) {
      return {
        code: "UPLOAD_FAILED",
        message: `No upload URL for ${file.name}.`,
        videoId,
      };
    }
    const put = await putWithRetry(
      input.ports,
      target.uploadUrl,
      file.body,
      target.contentType,
    );
    retries += put.retries;
    if (!put.ok) {
      return {
        code: "UPLOAD_FAILED",
        message: `${file.name} could not be uploaded.`,
        videoId,
      };
    }
    uploaded.set(file.name, { playbackUrl: target.playbackUrl });
    uploadedBytes += file.body.size;
    uploadedThroughSeconds = contiguousDuration(entries, uploaded);
    const elapsed = Math.max(0.001, (input.now() - startedAt) / 1000);
    const finished = entries.every((entry) => uploaded.has(entry.name));
    if (
      !playbackReady &&
      uploadedThroughSeconds > 0 &&
      (uploadedThroughSeconds >= input.startupBufferSeconds || finished)
    ) {
      playbackReady = true;
    }
    input.onProgress({
      videoId,
      currentFile: file.name,
      uploadedThroughSeconds,
      bytesPerSecond: uploadedBytes / elapsed,
      retries,
      playbackReady,
    });

    const playlist = buildRemotePlaylist({
      entries: entries.map((entry) => ({
        name: entry.name,
        durationSeconds: entry.duration,
      })),
      uploaded,
      complete: false,
    });
    if (!playlist) continue;
    try {
      await input.ports.progress(videoId, playlist);
    } catch {
      return {
        code: "PLAYLIST_FAILED",
        message:
          "A segment uploaded, but the live playlist could not be updated.",
        videoId,
      };
    }
  }

  const completeText = buildRemotePlaylist({
    entries: entries.map((entry) => ({
      name: entry.name,
      durationSeconds: entry.duration,
    })),
    uploaded,
    complete: true,
  });
  try {
    await input.ports.complete(videoId, completeText);
  } catch {
    return {
      code: "PLAYLIST_FAILED",
      message: "The completed playlist could not be saved.",
      videoId,
    };
  }
  return { videoId, livePlaylistUrl };
}

function orderFiles(files: SegmentedFile[]): SegmentedFile[] {
  const init = files.filter((file) => file.name === "init.mp4");
  const segments = files
    .filter((file) => file.name.startsWith("seg_"))
    .sort((left, right) => left.name.localeCompare(right.name));
  const captions = files.filter((file) => file.name === "captions.vtt");
  return [...init, ...segments, ...captions];
}

function contiguousDuration(
  entries: SegmentedFile[],
  uploaded: ReadonlyMap<string, unknown>,
): number {
  let total = 0;
  for (const entry of entries) {
    if (!uploaded.has(entry.name)) break;
    total += entry.duration;
  }
  return total;
}

async function putWithRetry(
  ports: UploadPorts,
  url: string,
  body: Blob,
  contentType: string,
): Promise<{ ok: true; retries: number } | { ok: false; retries: number }> {
  let retries = 0;
  for (let attempt = 1; attempt <= PUT_ATTEMPTS; attempt += 1) {
    try {
      await ports.put(url, body, contentType);
      return { ok: true, retries };
    } catch {
      if (attempt === PUT_ATTEMPTS) return { ok: false, retries };
      retries += 1;
    }
  }
  return { ok: false, retries };
}
