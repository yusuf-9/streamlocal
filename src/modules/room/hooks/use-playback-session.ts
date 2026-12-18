import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import type { PlaybackInput } from "@/shared/contracts/realtime";
import { mediaPath } from "@/shared/contracts/paths";
import {
  PlaybackSession,
  type PlaybackView,
} from "../services/playback-session";

const INITIAL_VIEW: PlaybackView = {
  position: 0,
  playing: false,
  captions: false,
  subtitleError: false,
  error: "",
  blocked: false,
  buffering: false,
};

interface PlaybackSessionBinding {
  view: PlaybackView;
  command: (
    type: "playback.play" | "playback.pause" | "playback.seek",
    seconds: number,
  ) => void;
  toggle: () => void;
  syncWithHost: () => void;
  setCaptions: (enabled: boolean) => void;
  retry: () => void;
}

/**
 * Binds a PlaybackSession to the mounted video element. React supplies the
 * element ref, room projection and command sender, then renders the emitted
 * view. Unmount disposes media adapters without leaving the room.
 */
export function usePlaybackSession(
  mediaRef: RefObject<HTMLVideoElement | null>,
  snapshot: RoomSnapshot,
  video: NonNullable<RoomSnapshot["video"]>,
  token: string,
  connected: boolean,
  send: (input: PlaybackInput) => void,
  intervalSeconds: number,
): PlaybackSessionBinding {
  const sessionRef = useRef<PlaybackSession | null>(null);
  const latest = useRef({ snapshot, video, connected, send });
  const [view, setView] = useState<PlaybackView>(INITIAL_VIEW);
  const path = mediaPath(snapshot.room.id, video.id, "");

  useLayoutEffect(() => {
    latest.current = { snapshot, video, connected, send };
  });

  useEffect(() => {
    const media = mediaRef.current;
    if (!media) return;
    const session = new PlaybackSession({
      path,
      token,
      intervalSeconds,
      clock: () => Date.now(),
      send: (input) => latest.current.send(input),
      onView: setView,
    });
    session.update({
      snapshot: latest.current.snapshot,
      video: latest.current.video,
      connected: latest.current.connected,
    });
    session.attach(media);
    sessionRef.current = session;
    return () => {
      sessionRef.current = null;
      session.dispose();
    };
  }, [intervalSeconds, mediaRef, path, token]);

  useEffect(() => {
    sessionRef.current?.update({ snapshot, video, connected });
  }, [connected, snapshot, video]);

  useEffect(() => {
    sessionRef.current?.reconcile();
  }, [connected, snapshot.playback]);

  return {
    view,
    command: (type, seconds) => sessionRef.current?.command(type, seconds),
    toggle: () => sessionRef.current?.toggle(),
    syncWithHost: () => sessionRef.current?.syncWithHost(),
    setCaptions: (enabled) => sessionRef.current?.setCaptions(enabled),
    retry: () => sessionRef.current?.retry(),
  };
}
