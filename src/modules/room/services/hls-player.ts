import Hls from "hls.js";
import {
  startProgressivePlayback,
  type HlsConstructor,
  type ProgressiveHls,
} from "./hls-session";

/** Browser adapter for the starter progressive player. */
export default function attachProgressivePlayback(input: {
  livePlaylistUrl: string;
  playlistReady: boolean;
  video: HTMLVideoElement;
  previous: ProgressiveHls | null;
  readToken: () => string | null;
}): { player: ProgressiveHls | null; message: string | null } {
  return startProgressivePlayback({
    Hls: Hls as unknown as HlsConstructor,
    supported: Hls.isSupported(),
    events: {
      ERROR: Hls.Events.ERROR,
      FRAG_LOAD_ERROR: Hls.ErrorDetails.FRAG_LOAD_ERROR,
      MANIFEST_PARSED: Hls.Events.MANIFEST_PARSED,
    },
    livePlaylistUrl: input.livePlaylistUrl,
    playlistReady: input.playlistReady,
    video: input.video,
    previous: input.previous,
    origin: window.location.origin,
    readToken: input.readToken,
    log: (message, detail) => console.error(message, detail),
  });
}
