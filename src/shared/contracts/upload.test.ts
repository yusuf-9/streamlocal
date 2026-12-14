import { expect, it } from "vitest";
import { parseClientFrame } from "./realtime";
it("admits only canonical ordered segments and scoped filenames", () => {
  const parse = (name: string) =>
    parseClientFrame(
      JSON.stringify({
        type: "upload.authorize",
        requestId: "a",
        payload: {
          videoId: crypto.randomUUID(),
          init: "init.mp4",
          playlist: "playlist.m3u8",
          subtitle: null,
          segments: [{ name, durationSeconds: 1 }],
          offset: 0,
        },
      }),
    ).ok;
  expect(parse("seg_000.m4s")).toBe(true);
  for (const name of ["seg_001.m4s", "../seg_000.m4s", "seg_0000.m4s"])
    expect(parse(name)).toBe(false);
});
