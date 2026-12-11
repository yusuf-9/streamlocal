/** Object names the starter upload accepts. The client never chooses a bucket key. */
export const MEDIA_FILE_PATTERN = /^(init\.mp4|seg_\d{3,}\.m4s|captions\.vtt)$/;

export const MAX_DECLARED_FILES = 5001;
export const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;

export interface DeclaredMediaFile {
  name: string;
  duration: number;
}

export function mediaContentType(name: string): string {
  if (name === "init.mp4") return "video/mp4";
  if (name === "captions.vtt") return "text/vtt";
  return "video/iso.segment";
}

export function objectKey(
  roomId: string,
  videoId: string,
  name: string,
): string {
  return `rooms/${roomId}/videos/${videoId}/${name}`;
}

export function roomPrefix(roomId: string): string {
  return `rooms/${roomId}/`;
}

export function videoPrefix(roomId: string, videoId: string): string {
  return `rooms/${roomId}/videos/${videoId}/`;
}

export function stableMediaPath(
  roomId: string,
  videoId: string,
  name: string,
): string {
  return `/media/${roomId}/${videoId}/${encodeURIComponent(name)}`;
}

export function livePlaylistPath(roomId: string, videoId: string): string {
  return `/playlists/${roomId}/${videoId}/live.m3u8`;
}

export function finalPlaylistPath(roomId: string, videoId: string): string {
  return `/playlists/${roomId}/${videoId}/playlist.m3u8`;
}

/** Starter file-list rules, plus contiguous segment numbers from zero. */
export function declaredFilesError(files: DeclaredMediaFile[]): string | null {
  if (files.length < 2 || files.length > MAX_DECLARED_FILES) {
    return "Expected init.mp4, at least one segment, and optionally captions.vtt, with no more than 4,999 segments.";
  }

  const seen = new Set<string>();
  for (const file of files) {
    if (!MEDIA_FILE_PATTERN.test(file.name) || seen.has(file.name)) {
      return "Invalid or duplicate file name.";
    }
    const timed = file.name !== "init.mp4" && file.name !== "captions.vtt";
    if (
      timed
        ? !Number.isFinite(file.duration) || file.duration <= 0
        : file.duration !== 0
    ) {
      return `Invalid duration for ${file.name}.`;
    }
    seen.add(file.name);
  }

  if (!seen.has("init.mp4")) return "init.mp4 is required.";

  const segments = files
    .filter((file) => file.name.startsWith("seg_"))
    .map((file) => Number(file.name.slice(4, -4)));
  if (segments.length === 0) return "At least one segment is required.";
  const ordered = [...segments].sort((left, right) => left - right);
  for (let index = 0; index < ordered.length; index += 1) {
    if (ordered[index] !== index) {
      return "Segment names must be contiguous from seg_000.";
    }
  }
  return null;
}
