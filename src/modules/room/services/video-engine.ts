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
    failed("Video playback requires a browser with Media Source Extensions.");
    return;
  }
  const prefix = new URL(path, location.origin).href;
  const engine = new RecordingPlayer({
    loader: WorkerMediaLoader,
    startPosition: 0,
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
  engine.on(Hls.Events.ERROR, (_, error) => {
    if (!error.fatal) return;
    console.warn("Video playback failed.", error.type, error.details);
    failed(
      error.type === Hls.ErrorTypes.MEDIA_ERROR
        ? "This browser could not decode the video or audio."
        : "Video could not load. Check your connection and retry.",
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
  failed: () => void,
) {
  const controller = new AbortController();
  const track = document.createElement("track");
  track.kind = "subtitles";
  track.label = "Subtitles";
  track.default = true;
  track.onerror = failed;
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
        failed();
        return;
      }
      const bytes = await response.arrayBuffer();
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(new Blob([bytes], { type: "text/vtt" }));
      track.src = url;
      media.append(track);
      track.track.mode = "showing";
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
      if (error instanceof TypeError)
        console.warn("Subtitle request failed.", error.name);
      else console.error("Unexpected subtitle failure.");
      failed();
    }
  }
  void load();
  return () => {
    controller.abort();
    track.onerror = null;
    track.remove();
    if (url) URL.revokeObjectURL(url);
  };
}
