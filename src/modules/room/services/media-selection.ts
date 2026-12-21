import { MediaFailure } from "./media-failure";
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
      if (
        !/^(h264|hevc|vp9|av1)\b/i.test(stream.info) ||
        stream.info.includes("attached pic")
      )
        return {
          ...stream,
          kind: "video",
          selectable: false,
          unavailableReason: "Unsupported video track.",
        };
      return {
        ...stream,
        kind: "video",
        selectable: true,
        unavailableReason: null,
      };
    }
    if (stream.type === "Audio") {
      if (!/^(aac|opus)\b/i.test(stream.info))
        return {
          ...stream,
          kind: "audio",
          selectable: false,
          unavailableReason: "Unsupported audio track.",
        };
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
    if (
      subtitle &&
      !/^(subrip|srt|ass|ssa|webvtt|mov_text|text)\b/i.test(stream.info)
    )
      return {
        ...stream,
        kind: "subtitle",
        selectable: false,
        unavailableReason: "Unsupported subtitle format.",
      };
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
  if (
    streams.some((stream) => stream.kind === "audio") &&
    !streams.some((stream) => stream.kind === "audio" && stream.selectable)
  ) {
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
  audioStream: number | null,
  segmentSeconds = 6,
): string[] {
  return [
    "-i",
    `/input/${fileName}`,
    "-map",
    `0:${videoStream}`,
    ...(audioStream === null ? [] : ["-map", `0:${audioStream}`]),
    "-c",
    "copy",
    "-f",
    "hls",
    "-hls_time",
    String(segmentSeconds),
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

export interface TrackSelection {
  video: number;
  audio: number | null;
  subtitle: number | null;
}

/**
 * Reads metadata from the selected streams only. Unsupported alternate
 * streams must never exclude a valid combination.
 */
export function uploadMetadata(
  file: File,
  lines: string[],
  selection: TrackSelection,
) {
  if (!lines.some((l) => /^Input #0, (mov,mp4|matroska,webm)/.test(l)))
    throw new MediaFailure("Choose an MP4, MOV, MKV or WebM file.");
  const streams = classifyStreams(parseProbeLog(lines));
  const error = mediaSelectionError(streams);
  if (error) throw new MediaFailure(error);
  const track = (kind: string, id: number | null) =>
    streams.find((s) => s.selectable && s.kind === kind && s.index === id);
  const video = track("video", selection.video);
  const audio = track("audio", selection.audio);
  if (
    !video ||
    (!audio && streams.some((s) => s.kind === "audio")) ||
    (selection.subtitle !== null && !track("subtitle", selection.subtitle))
  )
    throw new MediaFailure("Select supported tracks.");
  const dimensions = trackDimensions(
    video,
    lines.join("\n").match(/Duration: ([\d:.]+)/)?.[1] ?? "",
  );
  if (!dimensions)
    throw new MediaFailure(
      "The video size, speed or duration could not be read.",
    );
  const videoCodec = video.info.split(/[ ,]/)[0] as
    "h264" | "hevc" | "vp9" | "av1";
  const audioCodec = audio
    ? (audio.info.split(/[ ,]/)[0] as "aac" | "opus")
    : null;
  const codecs = {
    h264: "avc1.42E01E",
    hevc: "hvc1.1.6.L93.B0",
    vp9: "vp09.00.10.08",
    av1: "av01.0.04M.08",
    aac: "mp4a.40.2",
    opus: "opus",
  };
  if (
    !globalThis.MediaSource?.isTypeSupported(
      'video/mp4; codecs="' + codecs[videoCodec] + '"',
    ) ||
    (audioCodec &&
      !MediaSource.isTypeSupported(
        'audio/mp4; codecs="' + codecs[audioCodec] + '"',
      ))
  )
    throw new MediaFailure(
      "This browser cannot play the selected codecs. Select other tracks or a different file.",
    );
  return {
    startId: crypto.randomUUID(),
    filename: file.name,
    fileSizeBytes: file.size,
    ...dimensions,
    videoCodec,
    audioCodec,
    hasSubtitles: selection.subtitle !== null,
    videoTrack: selection.video,
    audioTrack: selection.audio,
    subtitleTrack: selection.subtitle,
  };
}

/**
 * Reads the same dimensions for the track preview and the upload request.
 * Missing metadata stays unavailable until the host selects a valid track.
 */
export function trackDimensions(
  video: ProbeStream | undefined,
  durationText: string,
) {
  const size = /\b([1-9]\d*)x(\d+)\b/.exec(video?.info ?? "");
  const fps = /(\d+(?:\.\d+)?) (?:fps|tbr)/.exec(video?.info ?? "");
  const duration = /(\d+):(\d+):([\d.]+)/.exec(durationText);
  if (!size || !fps || !duration) return null;
  return {
    width: Number(size[1]),
    height: Number(size[2]),
    frameRate: Number(fps[1]),
    durationSeconds:
      Number(duration[1]) * 3600 +
      Number(duration[2]) * 60 +
      Number(duration[3]),
  };
}
