export interface PlaylistEntry {
  name: string;
  durationSeconds: number;
}

export interface UploadedPlaylistFile {
  playbackUrl: string;
}

/**
 * In-progress and final HLS text from the starter's buildRemotePlaylist.
 * Target duration stays fixed from the full planned segment list.
 */
export function buildRemotePlaylist(upload: {
  entries: PlaylistEntry[];
  uploaded: ReadonlyMap<string, UploadedPlaylistFile>;
  complete: boolean;
}): string {
  if (!upload.uploaded.has("init.mp4")) return "";
  const available = upload.entries.filter((entry) =>
    upload.uploaded.has(entry.name),
  );
  if (!available.length || upload.entries.length === 0) return "";

  const maxDuration = Math.max(
    1,
    ...upload.entries.map((entry) => Math.ceil(entry.durationSeconds)),
  );
  const init = upload.uploaded.get("init.mp4");
  if (!init) return "";
  const lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    `#EXT-X-TARGETDURATION:${maxDuration}`,
    "#EXT-X-MEDIA-SEQUENCE:0",
    "#EXT-X-START:TIME-OFFSET=0,PRECISE=YES",
    `#EXT-X-PLAYLIST-TYPE:${upload.complete ? "VOD" : "EVENT"}`,
    `#EXT-X-MAP:URI="${init.playbackUrl}"`,
  ];
  for (const entry of available) {
    const file = upload.uploaded.get(entry.name);
    if (!file) continue;
    lines.push(
      `#EXTINF:${entry.durationSeconds.toFixed(6)},`,
      file.playbackUrl,
    );
  }
  if (upload.complete) lines.push("#EXT-X-ENDLIST");
  return `${lines.join("\n")}\n`;
}

export function parseFfmpegSegments(
  playlist: string,
): Array<{ name: string; durationSeconds: number }> {
  const entries: Array<{ name: string; durationSeconds: number }> = [];
  let durationSeconds = 0;
  for (const line of playlist.split("\n")) {
    if (line.startsWith("#EXTINF:")) {
      durationSeconds = Number.parseFloat(line.slice("#EXTINF:".length));
    } else if (line && !line.startsWith("#")) {
      entries.push({ name: line.trim(), durationSeconds });
    }
  }
  return entries;
}

export interface PlaylistCheck {
  ok: true;
  mediaNames: string[];
}

export interface PlaylistProblem {
  ok: false;
  message: string;
}

/** Starter progress/complete checks plus stable same-origin media paths. */
export function checkPlaylistText(
  playlistText: string,
  options: {
    complete: boolean;
    mediaPath: (name: string) => string;
  },
): PlaylistCheck | PlaylistProblem {
  if (playlistText.length > 2 * 1024 * 1024) {
    return { ok: false, message: "Playlist is too large." };
  }
  if (!playlistText.startsWith("#EXTM3U\n")) {
    return {
      ok: false,
      message: options.complete
        ? "Expected a completed HLS playlist."
        : "Expected an in-progress HLS playlist with uploaded segments and no end marker.",
    };
  }
  const ended = playlistText.includes("#EXT-X-ENDLIST");
  if (options.complete) {
    if (!ended) {
      return { ok: false, message: "Expected a completed HLS playlist." };
    }
  } else if (
    ended ||
    !playlistText.includes("#EXT-X-MAP:") ||
    !playlistText.includes("#EXTINF:")
  ) {
    return {
      ok: false,
      message:
        "Expected an in-progress HLS playlist with uploaded segments and no end marker.",
    };
  }

  const mediaNames: string[] = [];
  const lines = playlistText.split("\n");
  for (const line of lines) {
    const map = line.match(/^#EXT-X-MAP:URI="([^"]+)"$/);
    if (map) {
      if (map[1] !== options.mediaPath("init.mp4")) {
        return { ok: false, message: "Playlist init path is not stable." };
      }
      mediaNames.push("init.mp4");
    } else if (line && !line.startsWith("#")) {
      if (line.includes("X-Amz-") || line.startsWith("http")) {
        return { ok: false, message: "Playlist contains a signed media URL." };
      }
      const name = decodeMediaName(line, options.mediaPath);
      if (!name) {
        return { ok: false, message: "Playlist media path is not stable." };
      }
      mediaNames.push(name);
    }
  }
  return { ok: true, mediaNames };
}

function decodeMediaName(
  path: string,
  mediaPath: (name: string) => string,
): string | null {
  const marker = "/";
  const slash = path.lastIndexOf(marker);
  if (slash < 0) return null;
  let name: string;
  try {
    name = decodeURIComponent(path.slice(slash + 1));
  } catch {
    return null;
  }
  if (path !== mediaPath(name)) return null;
  return name;
}
