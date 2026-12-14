import { expect, test } from "vitest";
import { parseFfmpegSegments } from "./playlist";

test("reads filenames and actual segment durations from FFmpeg output", () => {
  expect(
    parseFfmpegSegments(
      "#EXTM3U\n#EXTINF:4.1,\nseg_000.m4s\n#EXTINF:6.32,\nseg_001.m4s\n#EXT-X-ENDLIST\n",
    ),
  ).toEqual([
    { name: "seg_000.m4s", durationSeconds: 4.1 },
    { name: "seg_001.m4s", durationSeconds: 6.32 },
  ]);
});
