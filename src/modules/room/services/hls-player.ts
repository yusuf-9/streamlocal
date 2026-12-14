import Hls from "hls.js";
import { createMediaHeaderSetup, isWorkerMediaRequest } from "./hls-session";

/**
 * Attaches HLS.js to a compatible player with room-scoped media credentials.
 * Call the returned cleanup function before replacing the media session.
 */
export function attachHls(input: {
  player: HTMLVideoElement;
  playlist: string;
  origin: string;
  token: () => string | null;
  onFailure: () => void;
}): (() => void) | null {
  if (!Hls.isSupported() || !isWorkerMediaRequest(input.playlist, input.origin))
    return null;
  const hls = new Hls({
    xhrSetup: createMediaHeaderSetup(input.origin, input.token),
    debug: false,
  });
  hls.on(Hls.Events.ERROR, (_event, data) => {
    if (data.fatal) input.onFailure();
  });
  hls.loadSource(input.playlist);
  hls.attachMedia(input.player);
  return () => hls.destroy();
}
