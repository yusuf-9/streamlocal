import { describe, expect, it, vi } from "vitest";
import {
  acceptFileSize,
  captionArguments,
  classifyStreams,
  fileFingerprint,
  loadProcessorAfterAcceptedFile,
  mediaSelectionError,
  parseProbeLog,
  segmentArguments,
} from "./media-selection";

describe("file acceptance", () => {
  it("rejects an oversized file before FFmpeg is downloaded", async () => {
    const processor = { load: vi.fn(async () => undefined) };
    const result = await loadProcessorAfterAcceptedFile(
      2_147_483_649,
      2_147_483_648,
      processor,
    );

    expect(result).toEqual({
      ok: false,
      code: "FILE_TOO_LARGE",
      message: "This file is 2147483649 bytes. The limit is 2147483648 bytes.",
    });
    expect(processor.load).not.toHaveBeenCalled();
  });

  it("downloads FFmpeg only after the file is within the limit", async () => {
    const processor = { load: vi.fn(async () => undefined) };
    await expect(
      loadProcessorAfterAcceptedFile(100, 2_147_483_648, processor),
    ).resolves.toEqual({ ok: true });
    expect(processor.load).toHaveBeenCalledOnce();
    expect(acceptFileSize(100, 100)).toEqual({ ok: true });
  });
});

describe("probe classification", () => {
  const lines = [
    "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from '/probe/movie.mp4':",
    "  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p",
    "  Stream #0:1[0x2](eng): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz",
    "  Stream #0:2[0x3](eng): Audio: ac3 (ac-3 / 0x332D6361), 48000 Hz",
    "  Stream #0:3[0x4](eng): Subtitle: subrip (tx3g / 0x67337874)",
    "  Stream #0:4[0x5](eng): Subtitle: hdmv_pgs_subtitle (pgs)",
  ];

  it("keeps image subtitles unavailable and lets the host pick the other tracks", () => {
    const streams = classifyStreams(parseProbeLog(lines));
    expect(streams.find((stream) => stream.index === 4)).toMatchObject({
      selectable: false,
      unavailableReason: "Image subtitles are unavailable.",
    });
    expect(
      streams.filter((stream) => stream.kind === "video" && stream.selectable),
    ).toHaveLength(1);
    expect(
      streams.filter((stream) => stream.kind === "audio" && stream.selectable),
    ).toHaveLength(1);
    expect(streams[2].selectable).toBe(false);
    expect(
      streams.filter(
        (stream) => stream.kind === "subtitle" && stream.selectable,
      ),
    ).toHaveLength(1);
    expect(mediaSelectionError(streams)).toBeNull();
  });

  it("describes an unsupported file so another file can be chosen", () => {
    const streams = classifyStreams(
      parseProbeLog(["  Stream #0:0: Audio: aac, 48000 Hz, stereo"]),
    );
    expect(mediaSelectionError(streams)).toBe(
      "This file does not have a video track this room can play. Choose another file.",
    );
  });
});

describe("starter ffmpeg arguments", () => {
  it("stream-copies the whole file without a duration limit", () => {
    const args = segmentArguments("movie.mp4", 0, 1);
    expect(args).toContain("-c");
    expect(args).toContain("copy");
    expect(args).not.toContain("-t");
    expect(args).toContain("seg_%03d.m4s");
    expect(captionArguments("movie.mp4", 3)).toEqual([
      "-i",
      "/input/movie.mp4",
      "-map",
      "0:3",
      "-c:s",
      "webvtt",
      "-f",
      "webvtt",
      "captions.vtt",
    ]);
  });
});

describe("file fingerprint", () => {
  it("repeats for the same name, size, time, and edge bytes", async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3, 4])]);
    const file = {
      name: "movie.mp4",
      size: blob.size,
      lastModified: 9,
      slice: (start: number, end?: number) => blob.slice(start, end),
    };
    await expect(fileFingerprint(file)).resolves.toBe(
      await fileFingerprint(file),
    );
  });
});
it("accepts silent video and enforces decimal limits", () => {
  expect(
    mediaSelectionError(
      classifyStreams(parseProbeLog(["Stream #0:0: Video: h264, yuv420p"])),
    ),
  ).toBeNull();
  expect(acceptFileSize(2000000000, 2000000000).ok).toBe(true);
  expect(acceptFileSize(2000000001, 2000000000).ok).toBe(false);
});
