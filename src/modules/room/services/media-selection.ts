const IMAGE_SUBTITLE = /pgs|dvd_subtitle|dvb_subtitle|xsub|vobsub/i;
const PROBE_STREAM = /^\s*Stream #0:(\d+)[^:]*: (\w+): (.*)$/;
const FINGERPRINT_SAMPLE_BYTES = 8 * 1024 * 1024;

export interface ProbeStream {
  index: number;
  type: string;
  info: string;
}

export interface ClassifiedStream extends ProbeStream {
  kind: "video" | "audio" | "subtitle" | "other";
  selectable: boolean;
  unavailableReason: string | null;
}

export interface FingerprintSource {
  name: string;
  size: number;
  lastModified: number;
  slice: (start: number, end?: number) => Blob;
}

/** Reject before FFmpeg is downloaded. The message includes the real size and the limit. */
export function acceptFileSize(
  sizeBytes: number,
  limitBytes: number,
): { ok: true } | { ok: false; code: "FILE_TOO_LARGE"; message: string } {
  if (sizeBytes > limitBytes) {
    return {
      ok: false,
      code: "FILE_TOO_LARGE",
      message: `This file is ${sizeBytes} bytes. The limit is ${limitBytes} bytes.`,
    };
  }
  return { ok: true };
}

export async function loadProcessorAfterAcceptedFile(
  sizeBytes: number,
  limitBytes: number,
  processor: { load: () => Promise<void> },
): Promise<
  { ok: true } | { ok: false; code: "FILE_TOO_LARGE"; message: string }
> {
  const accepted = acceptFileSize(sizeBytes, limitBytes);
  if (!accepted.ok) return accepted;
  await processor.load();
  return accepted;
}

export function parseProbeLog(lines: readonly string[]): ProbeStream[] {
  const streams: ProbeStream[] = [];
  for (const line of lines) {
    const match = PROBE_STREAM.exec(line);
    if (!match) continue;
    streams.push({
      index: Number(match[1]),
      type: match[2] ?? "",
      info: match[3] ?? "",
    });
  }
  return streams;
}

export function classifyStreams(
  streams: readonly ProbeStream[],
): ClassifiedStream[] {
  return streams.map((stream) => {
    const subtitle = stream.type.toLowerCase() === "subtitle";
    const imageSubtitle = subtitle && IMAGE_SUBTITLE.test(stream.info);
    if (stream.type === "Video") {
      return {
        ...stream,
        kind: "video",
        selectable: true,
        unavailableReason: null,
      };
    }
    if (stream.type === "Audio") {
      return {
        ...stream,
        kind: "audio",
        selectable: true,
        unavailableReason: null,
      };
    }
    if (subtitle && imageSubtitle) {
      return {
        ...stream,
        kind: "subtitle",
        selectable: false,
        unavailableReason: "Image subtitles are unavailable.",
      };
    }
    if (subtitle) {
      return {
        ...stream,
        kind: "subtitle",
        selectable: true,
        unavailableReason: null,
      };
    }
    return {
      ...stream,
      kind: "other",
      selectable: false,
      unavailableReason: "This track is not included.",
    };
  });
}

export function mediaSelectionError(
  streams: readonly ClassifiedStream[],
): string | null {
  if (!streams.some((stream) => stream.kind === "video" && stream.selectable)) {
    return "This file does not have a video track this room can play. Choose another file.";
  }
  if (!streams.some((stream) => stream.kind === "audio" && stream.selectable)) {
    return "This file does not have an audio track this room can play. Choose another file.";
  }
  return null;
}

/** Name, size, lastModified, and a SHA-256 of the first and last 8 MiB. */
export async function fileFingerprint(
  file: FingerprintSource,
): Promise<string> {
  const head = await file.slice(0, FINGERPRINT_SAMPLE_BYTES).arrayBuffer();
  const tail = await file
    .slice(Math.max(0, file.size - FINGERPRINT_SAMPLE_BYTES))
    .arrayBuffer();
  const combined = new Uint8Array(head.byteLength + tail.byteLength);
  combined.set(new Uint8Array(head), 0);
  combined.set(new Uint8Array(tail), head.byteLength);
  const digest = await crypto.subtle.digest("SHA-256", combined);
  const hex = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `${file.name}:${file.size}:${file.lastModified}:${hex}`;
}

/** Starter stream-copy of the whole file. There is no duration limit. */
export function segmentArguments(
  fileName: string,
  videoStream: number,
  audioStream: number,
): string[] {
  return [
    "-i",
    `/input/${fileName}`,
    "-map",
    `0:${videoStream}`,
    "-map",
    `0:${audioStream}`,
    "-c",
    "copy",
    "-f",
    "hls",
    "-hls_time",
    "4",
    "-hls_playlist_type",
    "vod",
    "-hls_segment_type",
    "fmp4",
    "-hls_fmp4_init_filename",
    "init.mp4",
    "-hls_segment_filename",
    "seg_%03d.m4s",
    "out.m3u8",
  ];
}

export function captionArguments(
  fileName: string,
  subtitleStream: number,
): string[] {
  return [
    "-i",
    `/input/${fileName}`,
    "-map",
    `0:${subtitleStream}`,
    "-c:s",
    "webvtt",
    "-f",
    "webvtt",
    "captions.vtt",
  ];
}
