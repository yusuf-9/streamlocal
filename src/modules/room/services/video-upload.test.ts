import { describe, expect, it, vi } from "vitest";
import type { CreateVideoResponse } from "@/shared/rest";
import {
  uploadIsSlow,
  uploadSegmentedVideo,
  type UploadPorts,
} from "./video-upload";

const videoId = "22222222-2222-4222-8222-222222222222";

function response(names: string[]): CreateVideoResponse {
  return {
    version: 1,
    videoId,
    livePlaylistUrl: `/playlists/room/${videoId}/live.m3u8`,
    files: names.map((name) => ({
      name,
      duration: name.startsWith("seg_") ? 60 : 0,
      contentType: name === "captions.vtt" ? "text/vtt" : "video/mp4",
      uploadUrl: `https://account.r2.cloudflarestorage.com/${name}?X-Amz-Signature=secret`,
      playbackUrl: `/media/room/${videoId}/${name}`,
    })),
  };
}

function media(durations: number[], captions = false) {
  return {
    originalName: "movie.mp4",
    inputSizeBytes: 3_000,
    fingerprint: "fingerprint",
    selectedVideoStream: 0,
    selectedAudioStream: 1,
    selectedSubtitleStream: captions ? 3 : null,
    files: [
      { name: "init.mp4", duration: 0, body: new Blob(["init"]) },
      ...durations.map((duration, index) => ({
        name: `seg_00${index}.m4s`,
        duration,
        body: new Blob([`segment-${index}`]),
      })),
      ...(captions
        ? [{ name: "captions.vtt", duration: 0, body: new Blob(["WEBVTT"]) }]
        : []),
    ],
  };
}

describe("segment upload", () => {
  it("signs every file once and posts a live playlist after each uploaded segment", async () => {
    const playlists: string[] = [];
    const puts: string[] = [];
    let now = 1_000;
    const ports: UploadPorts = {
      create: vi.fn(async (body: { files: Array<{ name: string }> }) =>
        response(body.files.map((file) => file.name)),
      ),
      progress: vi.fn(async (_videoId, playlist) => {
        playlists.push(playlist);
      }),
      complete: vi.fn(async (_videoId, playlist) => {
        playlists.push(playlist);
      }),
      put: vi.fn(async (url) => {
        puts.push(url);
      }),
    };
    const ready: boolean[] = [];

    const result = await uploadSegmentedVideo({
      media: media([60, 60, 60]),
      startupBufferSeconds: 120,
      ports,
      now: () => now,
      onProgress: (progress) => {
        now += 1_000;
        ready.push(progress.playbackReady);
      },
    });

    expect(ports.create).toHaveBeenCalledOnce();
    expect(puts).toHaveLength(4);
    expect(playlists).toHaveLength(4);
    expect(playlists[0]).toContain("#EXT-X-PLAYLIST-TYPE:EVENT");
    expect(playlists[0]).not.toContain("#EXT-X-ENDLIST");
    expect(playlists[0]).not.toContain("X-Amz-");
    expect(playlists[0]).toContain("#EXT-X-TARGETDURATION:60");
    expect(playlists.at(-1)).toContain("#EXT-X-PLAYLIST-TYPE:VOD");
    expect(playlists.at(-1)).toContain("#EXT-X-ENDLIST");
    expect(ready).toEqual([false, false, true, true]);
    expect(result).toMatchObject({ videoId });
  });

  it("starts a short file when the last segment is uploaded and retries a failed PUT", async () => {
    let attempts = 0;
    const ready: number[] = [];
    const ports: UploadPorts = {
      create: vi.fn(async (body: { files: Array<{ name: string }> }) =>
        response(body.files.map((file) => file.name)),
      ),
      progress: vi.fn(async () => undefined),
      complete: vi.fn(async () => undefined),
      put: vi.fn(async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("network");
      }),
    };

    await uploadSegmentedVideo({
      media: media([30], true),
      startupBufferSeconds: 120,
      ports,
      now: () => 5_000,
      onProgress: (progress) => {
        if (progress.playbackReady) ready.push(progress.uploadedThroughSeconds);
      },
    });

    expect(attempts).toBe(4);
    expect(ready[0]).toBe(30);
    expect(uploadIsSlow(99, 1_000, 10)).toBe(true);
    expect(uploadIsSlow(200, 1_000, 10)).toBe(false);
  });
});
