import { describe, expect, it, vi } from "vitest";
import {
  beforeUnloadAction,
  captionsTrackSrc,
  isWorkerMediaRequest,
  startProgressivePlayback,
  type ProgressiveHls,
  type ProgressiveHlsOptions,
} from "./hls-session";

class FakeHls implements ProgressiveHls {
  static options: ProgressiveHlsOptions | null = null;
  static instances: FakeHls[] = [];
  readonly handlers = new Map<string, (...args: unknown[]) => void>();
  readonly sources: string[] = [];
  destroyed = false;

  constructor(options: ProgressiveHlsOptions) {
    FakeHls.options = options;
    FakeHls.instances.push(this);
  }

  public on(event: string, callback: (...args: unknown[]) => void): void {
    this.handlers.set(event, callback);
  }

  public loadSource(url: string): void {
    this.sources.push(url);
  }

  public attachMedia(): void {
    return undefined;
  }

  public destroy(): void {
    this.destroyed = true;
  }
}

const events = {
  ERROR: "error",
  FRAG_LOAD_ERROR: "frag",
  MANIFEST_PARSED: "parsed",
};

describe("progressive playback", () => {
  it("loads the live playlist once with a bearer token only on worker requests", () => {
    FakeHls.options = null;
    FakeHls.instances = [];
    const previous = new FakeHls({ startPosition: 0, debug: false });
    const play = vi.fn(async () => undefined);
    const log = vi.fn();
    const started = startProgressivePlayback({
      Hls: FakeHls,
      supported: true,
      events,
      livePlaylistUrl: "https://room.local/playlists/room/video/live.m3u8",
      playlistReady: true,
      video: { play },
      previous,
      origin: "https://room.local",
      readToken: () => "participant-token",
      log,
    });

    expect(previous.destroyed).toBe(true);
    expect(FakeHls.options).toMatchObject({ startPosition: 0, debug: false });
    expect(started.player?.loadSource).toBeTypeOf("function");
    const headers = new Map<string, string>();
    const options = FakeHls.options as unknown as ProgressiveHlsOptions;
    options.xhrSetup?.(
      { setRequestHeader: (name, value) => headers.set(name, value) },
      "https://room.local/playlists/room/video/live.m3u8",
    );
    expect(headers.get("Authorization")).toBe("Bearer participant-token");
    headers.clear();
    options.xhrSetup?.(
      { setRequestHeader: (name, value) => headers.set(name, value) },
      "https://account.r2.cloudflarestorage.com/seg_000.m4s?X-Amz-Signature=secret",
    );
    expect(headers.size).toBe(0);
    if (started.player) {
      FakeHls.instances.at(-1)?.handlers.get("parsed")?.();
    }
    expect(play).toHaveBeenCalledOnce();
    expect(FakeHls.instances.at(-1)?.sources).toEqual([
      "https://room.local/playlists/room/video/live.m3u8",
    ]);
    expect(
      isWorkerMediaRequest(
        "https://account.r2.cloudflarestorage.com/object",
        "https://room.local",
      ),
    ).toBe(false);
  });

  it("fails in-progress playback when hls.js is unsupported and does not assign a media source", () => {
    const started = startProgressivePlayback({
      Hls: FakeHls,
      supported: false,
      events,
      livePlaylistUrl: "https://room.local/playlists/room/video/live.m3u8",
      playlistReady: true,
      video: { play: async () => undefined },
      previous: null,
      origin: "https://room.local",
      readToken: () => null,
    });
    expect(started.player).toBeNull();
    expect(started.message).toBe(
      "In-progress playback requires hls.js support in this browser.",
    );
    expect(beforeUnloadAction(true)).toBe("warn");
    expect(beforeUnloadAction(false)).toBe("leave");
    expect(
      captionsTrackSrc(
        "/media/room/video/captions.vtt",
        "token",
        "https://room.local",
      ),
    ).toBe("/media/room/video/captions.vtt?access_token=token");
  });
});
