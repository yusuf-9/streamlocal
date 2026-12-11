import { describe, expect, it } from "vitest";
import { buildRemotePlaylist, checkPlaylistText } from "./playlist";
import { declaredFilesError, stableMediaPath } from "./names";

const roomId = "11111111-1111-4111-8111-111111111111";
const videoId = "22222222-2222-4222-8222-222222222222";

function playbackUrl(name: string): string {
  return stableMediaPath(roomId, videoId, name);
}

describe("starter HLS playlist", () => {
  const entries = [
    { name: "seg_000.m4s", durationSeconds: 4 },
    { name: "seg_001.m4s", durationSeconds: 4.5 },
  ];

  it("lists only uploaded segments and omits the end marker", () => {
    const uploaded = new Map([
      ["init.mp4", { playbackUrl: playbackUrl("init.mp4") }],
      ["seg_000.m4s", { playbackUrl: playbackUrl("seg_000.m4s") }],
    ]);

    const text = buildRemotePlaylist({
      entries,
      uploaded,
      complete: false,
    });

    expect(text).toBe(
      [
        "#EXTM3U",
        "#EXT-X-VERSION:7",
        "#EXT-X-TARGETDURATION:5",
        "#EXT-X-MEDIA-SEQUENCE:0",
        "#EXT-X-START:TIME-OFFSET=0,PRECISE=YES",
        "#EXT-X-PLAYLIST-TYPE:EVENT",
        `#EXT-X-MAP:URI="${playbackUrl("init.mp4")}"`,
        "#EXTINF:4.000000,",
        playbackUrl("seg_000.m4s"),
        "",
      ].join("\n"),
    );
    expect(text.includes("#EXT-X-ENDLIST")).toBe(false);
    expect(text.includes("X-Amz-")).toBe(false);
  });

  it("keeps the target duration from every planned segment and ends the completed list", () => {
    const uploaded = new Map(
      ["init.mp4", "seg_000.m4s", "seg_001.m4s"].map((name) => [
        name,
        { playbackUrl: playbackUrl(name) },
      ]),
    );

    const text = buildRemotePlaylist({ entries, uploaded, complete: true });

    expect(text).toContain("#EXT-X-TARGETDURATION:5");
    expect(text).toContain("#EXT-X-PLAYLIST-TYPE:VOD");
    expect(text.endsWith("#EXT-X-ENDLIST\n")).toBe(true);
  });

  it("rejects a progress playlist that already has an end marker or a signed URL", () => {
    const progress = buildRemotePlaylist({
      entries,
      uploaded: new Map([
        ["init.mp4", { playbackUrl: playbackUrl("init.mp4") }],
        ["seg_000.m4s", { playbackUrl: playbackUrl("seg_000.m4s") }],
      ]),
      complete: false,
    });
    expect(
      checkPlaylistText(progress, { complete: false, mediaPath: playbackUrl })
        .ok,
    ).toBe(true);
    expect(
      checkPlaylistText(`${progress}#EXT-X-ENDLIST\n`, {
        complete: false,
        mediaPath: playbackUrl,
      }).ok,
    ).toBe(false);
    expect(
      checkPlaylistText(
        progress.replace(playbackUrl("seg_000.m4s"), "https://r2.example/x"),
        { complete: false, mediaPath: playbackUrl },
      ).ok,
    ).toBe(false);
  });
});

describe("declared upload files", () => {
  it("requires init, one segment, and contiguous names", () => {
    expect(
      declaredFilesError([
        { name: "init.mp4", duration: 0 },
        { name: "seg_000.m4s", duration: 4 },
        { name: "captions.vtt", duration: 0 },
      ]),
    ).toBeNull();
    expect(
      declaredFilesError([
        { name: "init.mp4", duration: 0 },
        { name: "seg_001.m4s", duration: 4 },
      ]),
    ).toMatch(/contiguous/);
  });
});
