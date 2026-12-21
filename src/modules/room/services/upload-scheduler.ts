import { MediaFailure, mediaStep } from "./media-failure";
import { mediaPath } from "@/shared/contracts/paths";
import {
  manifestSchema,
  SIGNING_WINDOW,
  type Manifest,
  type Grants,
} from "@/shared/contracts/upload";
import type { SegmentedOutput } from "./ffmpeg-processor";

export interface TransferStats {
  sent: number;
  total: number;
  bytesPerSecond?: number;
}

interface Options {
  transferStats?: (stats: TransferStats) => void;
  now?: () => number;
  roomId: string;
  videoId: string;
  origin: string;
  concurrency: number;
  retries: number;
  authorize: (manifest: Manifest) => Promise<Grants>;
  progress: (count: number, duration: number) => Promise<void>;
  put?: (url: string, body: Blob, signal: AbortSignal) => Promise<void>;
  wait?: (ms: number) => Promise<void>;
}

async function put(url: string, body: Blob, signal: AbortSignal) {
  const response = await mediaStep(
    () =>
      fetch(url, {
        method: "PUT",
        body,
        headers: { "Cache-Control": "no-store" },
        signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
      }),
    "The browser could not reach upload storage.",
    signal,
  );
  if (!response.ok)
    throw new MediaFailure(
      `Storage rejected the upload (HTTP ${response.status}).`,
    );
}

/**
 * Keeps acknowledged objects across attempts. A single publication chain
 * serializes playlist replacement independently of parallel segment delivery.
 */
export class UploadScheduler {
  private readonly manifest: Manifest;
  private readonly files: Map<string, Blob>;
  private readonly successful = new Set<string>();
  private readonly grants = new Map<number, Promise<Grants>>();
  private sent = 0;
  private readonly total: number;
  private attemptStart = 0;
  private attemptBytes = 0;
  private published = 0;
  private reported = 0;
  private lastPlaylistAt = 0;
  private readonly wait: (ms: number) => Promise<void>;

  constructor(
    output: SegmentedOutput,
    private readonly options: Options,
  ) {
    this.files = new Map(output.files.map((f) => [f.name, f.body]));
    this.total = output.files.reduce((sum, file) => sum + file.body.size, 0);
    this.wait =
      options.wait ??
      ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    const parsed = manifestSchema.safeParse({
      videoId: options.videoId,
      init: "init.mp4",
      playlist: "playlist.m3u8",
      subtitle: this.files.has("captions.vtt") ? "captions.vtt" : null,
      offset: 0,
      segments: output.files
        .filter((f) => f.name.endsWith(".m4s"))
        .map((f) => ({ name: f.name, durationSeconds: f.duration })),
    });
    if (!parsed.success)
      throw new MediaFailure(
        "The video processor returned an invalid segment list.",
        { cause: parsed.error },
      );
    this.manifest = parsed.data;
  }

  /**
   * Resume with fresh grants, including after a socket reconnect. A failed
   * lane stops new work and waits for peers before offering another attempt.
   */
  async run(signal: AbortSignal) {
    this.grants.clear();
    this.attemptStart = this.options.now?.() ?? performance.now();
    this.attemptBytes = this.sent;
    this.options.transferStats?.({ sent: this.sent, total: this.total });
    const { init, subtitle, segments } = this.manifest;
    await this.upload(init, 0, signal);
    if (subtitle) await this.upload(subtitle, 0, signal);
    let cursor = 0;
    let failed = false;
    let publication = Promise.resolve();
    const lane = async () => {
      try {
        while (!failed && cursor < segments.length) {
          signal.throwIfAborted();
          const i = cursor++;
          await this.upload(segments[i].name, i, signal);
          publication = publication.then(() => this.publish(signal));
          await publication;
        }
      } catch (error: unknown) {
        failed = true;
        throw error;
      }
    };
    const results = await Promise.allSettled(
      Array.from(
        { length: Math.min(this.options.concurrency, segments.length) },
        lane,
      ),
    );
    const failure = results.find((r) => r.status === "rejected");
    if (failure) throw failure.reason;
  }

  private async upload(name: string, index: number, signal: AbortSignal) {
    if (this.successful.has(name)) return;
    const body = this.files.get(name);
    if (!body) throw new MediaFailure("A prepared video segment is missing.");
    await this.transfer(name, body, index, signal);
    this.successful.add(name);
    // Count each accepted media object once. Playlist replacements and
    // retries are network overhead, outside the prepared media total.
    this.sent += body.size;
    const elapsed =
      ((this.options.now?.() ?? performance.now()) - this.attemptStart) / 1000;
    const bytesPerSecond =
      elapsed >= 2 ? (this.sent - this.attemptBytes) / elapsed : undefined;
    this.options.transferStats?.({
      sent: this.sent,
      total: this.total,
      bytesPerSecond,
    });
  }

  private async transfer(
    name: string,
    body: Blob,
    index: number,
    signal: AbortSignal,
  ) {
    const offset = Math.floor(index / SIGNING_WINDOW) * SIGNING_WINDOW;
    const playlistOnly = name === this.manifest.playlist;
    const cacheKey = playlistOnly ? -1 : offset;
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try {
        let pending = this.grants.get(cacheKey);
        if (!pending) {
          pending = this.options.authorize({
            ...this.manifest,
            offset,
            playlistOnly,
          });
          this.grants.set(cacheKey, pending);
        }
        let grant = await pending;
        if (grant.expiresAt <= Date.now() || !grant.urls[name]) {
          signal.throwIfAborted();
          const fresh = this.options.authorize({
            ...this.manifest,
            offset,
            playlistOnly,
          });
          this.grants.set(cacheKey, fresh);
          grant = await fresh;
        }
        signal.throwIfAborted();
        const url = grant.urls[name];
        if (!url || grant.videoId !== this.manifest.videoId)
          throw new MediaFailure("The room returned an invalid upload link.");
        await (this.options.put ?? put)(url, body, signal);
        if (playlistOnly) this.grants.delete(cacheKey);
        return;
      } catch (error: unknown) {
        this.grants.delete(cacheKey);
        if (signal.aborted || attempt >= this.options.retries) throw error;
        await this.wait(1000 * 2 ** attempt);
      }
    }
  }

  private async publish(signal: AbortSignal) {
    const { segments, playlist, videoId } = this.manifest;
    let count = this.published;
    while (count < segments.length && this.successful.has(segments[count].name))
      count++;
    if (!count || count === this.reported) return;
    const prefix = segments.slice(0, count);
    const duration = prefix.reduce((sum, s) => sum + s.durationSeconds, 0);
    if (count > this.published) {
      const absolute = (name: string) =>
        new URL(
          mediaPath(this.options.roomId, videoId, name),
          this.options.origin,
        ).href;
      const final = count === segments.length;
      const text = [
        "#EXTM3U",
        "#EXT-X-VERSION:7",
        "#EXT-X-TARGETDURATION:" +
          Math.ceil(Math.max(...segments.map((s) => s.durationSeconds))),
        "#EXT-X-PLAYLIST-TYPE:" + (final ? "VOD" : "EVENT"),
        '#EXT-X-MAP:URI="' + absolute("init.mp4") + '"',
        ...prefix.flatMap((s) => [
          "#EXTINF:" + s.durationSeconds + ",",
          absolute(s.name),
        ]),
        ...(final ? ["#EXT-X-ENDLIST"] : []),
        "",
      ].join("\n");
      const delay = this.lastPlaylistAt + 1000 - Date.now();
      if (delay > 0) await this.wait(delay);
      await this.transfer(
        playlist,
        new Blob([text], { type: "application/vnd.apple.mpegurl" }),
        count - 1,
        signal,
      );
      this.lastPlaylistAt = Date.now();
      this.published = count;
    }
    signal.throwIfAborted();
    await this.options.progress(count, duration);
    this.reported = count;
  }
}
