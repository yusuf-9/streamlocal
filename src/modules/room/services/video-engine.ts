import { hlsFailure, mediaResponseDetail } from "./media-failure";
import { reportError, withReference } from "@/common/services/error-reporting";
import Hls, {
  type LoaderContext,
  type LoaderConfiguration,
  type LoaderCallbacks,
} from "hls.js";

/**
 * HLS.js normally reloads EVENT playlists at the final redirect URL. Retain
 * the Worker location so each refresh goes through authorization and receives
 * a new short-lived redirect, including the final VOD update.
 */
class WorkerMediaLoader extends Hls.DefaultConfig.loader {
  override load(
    context: LoaderContext,
    config: LoaderConfiguration,
    callbacks: LoaderCallbacks<LoaderContext>,
  ) {
    super.load(context, config, {
      ...callbacks,
      onSuccess(response, stats, source, details) {
        callbacks.onSuccess(
          { ...response, url: context.url },
          stats,
          source,
          details,
        );
      },
    });
  }
}

/**
 * A growing recording retains its full timeline. Even a stalled player just
 * beyond the last fragment must never be moved to a calculated live edge.
 */
class RecordingPlayer extends Hls {
  override get liveSyncPosition() {
    return null;
  }
}

/**
 * Only canonical Worker media requests for this video may carry the JWT.
 * HLS.js owns transient retries. An exhausted load is retried explicitly by
 * the participant with a fresh playlist request.
 */
export function attachVideo(
  media: HTMLVideoElement,
  path: string,
  token: string,
  failed: (message: string) => void,
) {
  if (!Hls.isSupported()) {
    failed(
      withReference(
        "Video playback requires a browser with Media Source Extensions.",
        reportError("unsupported", {
          mediaSource: typeof MediaSource !== "undefined",
          managedMediaSource: "ManagedMediaSource" in window,
          nativeHls: Boolean(
            media.canPlayType("application/vnd.apple.mpegurl"),
          ),
        }),
      ),
    );
    return;
  }
  const prefix = new URL(path, location.origin).href;
  const engine = new RecordingPlayer({
    loader: WorkerMediaLoader,
    startPosition: 0,
    // Let HLS.js fetch further ahead when the published timeline allows it.
    maxBufferLength: 60,
    lowLatencyMode: false,
    liveSyncDurationCount: 3,
    liveMaxLatencyDurationCount: Infinity,
    maxLiveSyncPlaybackRate: 1,
    xhrSetup(xhr, url) {
      if (
        !url.startsWith(prefix) ||
        !/^(playlist\.m3u8|init\.mp4|seg_\d{3,4}\.m4s)$/.test(
          url.slice(prefix.length),
        )
      )
        throw new Error("Unexpected media location.");
      xhr.open("GET", url, true);
      xhr.setRequestHeader("Authorization", "Bearer " + token);
    },
  });
  let reported = false;
  engine.on(Hls.Events.ERROR, (_, error) => {
    if (!error.fatal || reported) return;
    reported = true;
    console.warn("Video playback failed.", error.type, error.details);
    const detail =
      error.networkDetails instanceof XMLHttpRequest
        ? mediaResponseDetail(error.networkDetails.response)
        : undefined;
    failed(
      withReference(
        detail ??
          hlsFailure(
            error.details,
            error.response?.code,
            error.type === Hls.ErrorTypes.MEDIA_ERROR,
          ),
        reportError("hls", error),
      ),
    );
  });
  engine.attachMedia(media);
  engine.loadSource(prefix + "playlist.m3u8");
  return () => engine.destroy();
}

/**
 * The text track consumes a local blob so native track fetching never needs
 * an authentication cookie or a token in its URL.
 */
export function attachCaptions(
  media: HTMLVideoElement,
  path: string,
  token: string,
  failed: (reference?: string, message?: string) => void,
  showText: (text: string) => void,
) {
  const controller = new AbortController();
  const track = document.createElement("track");
  track.kind = "subtitles";
  track.label = "Subtitles";
  // Let the browser parse and time WebVTT. Render only the plain text
  // in the overlay so moving the toolbar never resizes the picture.
  track.oncuechange = () => {
    const cues = Array.from(track.track.activeCues ?? []);
    showText(
      cues
        .map((cue) =>
          cue instanceof VTTCue ? cue.getCueAsHTML().textContent : "",
        )
        .join("\n"),
    );
  };
  track.onerror = () =>
    failed(
      reportError("subtitles"),
      "The browser could not read the subtitle track.",
    );
  let url: string | undefined;
  async function load() {
    try {
      const response = await fetch(path + "captions.vtt", {
        headers: { Authorization: "Bearer " + token },
        signal: controller.signal,
        cache: "no-store",
      });
      if (!response.ok) {
        console.warn("Subtitle request failed.", response.status);
        const size = Number(response.headers.get("Content-Length"));
        const detail =
          !response.redirected &&
          size > 0 &&
          size <= 2048 &&
          response.headers.get("Content-Type")?.includes("application/json")
            ? mediaResponseDetail(await response.text())
            : undefined;
        if (controller.signal.aborted) return;
        failed(
          reportError("subtitles", { message: detail }, response.status),
          detail ?? `The subtitle request failed (HTTP ${response.status}).`,
        );
        return;
      }
      const bytes = await response.arrayBuffer();
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(new Blob([bytes], { type: "text/vtt" }));
      track.src = url;
      media.append(track);
      track.track.mode = "hidden";
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
      if (error instanceof TypeError)
        console.warn("Subtitle request failed.", error.name);
      else console.error("Unexpected subtitle failure.");
      failed(
        reportError("subtitles", error),
        error instanceof TypeError
          ? "The browser could not download the subtitle track."
          : "The browser could not prepare subtitles.",
      );
    }
  }
  void load();
  return () => {
    controller.abort();
    track.onerror = null;
    track.oncuechange = null;
    track.remove();
    if (url) URL.revokeObjectURL(url);
  };
}
