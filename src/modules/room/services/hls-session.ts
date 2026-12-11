export interface ProgressiveHls {
  on: (event: string, callback: (...args: unknown[]) => void) => void;
  loadSource: (url: string) => void;
  attachMedia: (media: unknown) => void;
  destroy: () => void;
}

export interface ProgressiveHlsEvents {
  ERROR: string;
  FRAG_LOAD_ERROR?: string;
  MANIFEST_PARSED: string;
}

export interface ProgressiveHlsOptions {
  startPosition: number;
  debug: boolean;
  xhrSetup?: (
    xhr: { setRequestHeader: (name: string, value: string) => void },
    url: string,
  ) => void;
}

export interface HlsConstructor {
  new (options: ProgressiveHlsOptions): ProgressiveHls;
}

const IN_PROGRESS_UNSUPPORTED =
  "In-progress playback requires hls.js support in this browser.";

/** Same-origin playlist and media routes. Signed R2 hosts are excluded. */
export function isWorkerMediaRequest(url: string, origin: string): boolean {
  try {
    const parsed = new URL(url, origin);
    if (parsed.origin !== origin) return false;
    return (
      parsed.pathname.startsWith("/media/") ||
      parsed.pathname.startsWith("/playlists/")
    );
  } catch {
    return false;
  }
}

export function captionsTrackSrc(
  path: string,
  token: string,
  origin: string,
): string {
  const url = new URL(path, origin);
  url.searchParams.set("access_token", token);
  return `${url.pathname}${url.search}`;
}

export function beforeUnloadAction(uploadActive: boolean): "warn" | "leave" {
  return uploadActive ? "warn" : "leave";
}

/**
 * Starter playUploadedFromR2. The only addition is a bearer token on
 * same-origin Worker requests.
 */
export function startProgressivePlayback(input: {
  Hls: HlsConstructor;
  supported: boolean;
  events: ProgressiveHlsEvents;
  livePlaylistUrl: string;
  playlistReady: boolean;
  video: { play: () => Promise<void> };
  previous: ProgressiveHls | null;
  origin: string;
  readToken: () => string | null;
  log?: (message: string, detail?: unknown) => void;
}): { player: ProgressiveHls | null; message: string | null } {
  const log = input.log ?? (() => undefined);
  if (!input.playlistReady || !input.livePlaylistUrl) {
    return {
      player: input.previous,
      message: "Wait for the init file and first segment to upload.",
    };
  }
  if (!input.supported) {
    log(
      "[progressive-playback] hls.js is unavailable or Media Source Extensions are unsupported.",
    );
    return { player: input.previous, message: IN_PROGRESS_UNSUPPORTED };
  }

  input.previous?.destroy();
  let player: ProgressiveHls;
  try {
    player = new input.Hls({
      startPosition: 0,
      debug: false,
      xhrSetup: (xhr, url) => {
        const token = input.readToken();
        if (token && isWorkerMediaRequest(url, input.origin)) {
          xhr.setRequestHeader("Authorization", `Bearer ${token}`);
        }
      },
    });
  } catch (error) {
    log("[progressive-playback] Could not create hls.js instance.", error);
    return {
      player: null,
      message: `Could not start HLS playback: ${error instanceof Error ? error.message : "unknown error"}`,
    };
  }

  player.on(input.events.ERROR, (_event, data) => {
    log("[HLS ERROR]", data);
    if (
      input.events.FRAG_LOAD_ERROR &&
      typeof data === "object" &&
      data !== null &&
      "details" in data &&
      data.details === input.events.FRAG_LOAD_ERROR
    ) {
      log("[FRAGMENT LOAD ERROR]", data);
    }
  });
  player.on(input.events.MANIFEST_PARSED, () => {
    void input.video.play().catch((error: unknown) => {
      if (error instanceof Error && error.name === "AbortError") return;
      log("[progressive-playback] Browser rejected video.play().", error);
    });
  });
  player.loadSource(input.livePlaylistUrl);
  player.attachMedia(input.video);
  return { player, message: null };
}
