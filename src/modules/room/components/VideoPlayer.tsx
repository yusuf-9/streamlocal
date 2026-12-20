import { useCallback, useEffect, useRef, useState } from "react";
import {
  Captions,
  Maximize,
  Minimize,
  Pause,
  Play,
  RefreshCw,
  Volume2,
  VolumeX,
} from "lucide-react";
import { toast } from "sonner";
import Button from "@/common/components/Button";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import type { PlaybackInput } from "@/shared/contracts/realtime";
import { videoTime } from "@/shared/media/playback";
import { usePlaybackSession } from "../hooks/use-playback-session";

const CONTROLS_IDLE_MS = 2_500;

interface Props {
  snapshot: RoomSnapshot;
  video: NonNullable<RoomSnapshot["video"]>;
  token: string;
  send: (input: PlaybackInput) => void;
  connected: boolean;
  intervalSeconds: number;
}

/**
 * Renders the mounted player. PlaybackSession owns commands, synchronization
 * and media adapters. This component keeps element binding, fullscreen, idle
 * controls, keyboard shortcuts, volume and focus.
 */
export default function VideoPlayer({
  snapshot,
  video,
  token,
  send,
  connected,
  intervalSeconds,
}: Props) {
  const mediaRef = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const fullscreenControl = useRef<HTMLButtonElement>(null);
  const host = snapshot.room.hostParticipantId === snapshot.selfParticipantId;
  const hostOffline = host && !connected;
  const limit = video.availableDurationSeconds;
  const playback = usePlaybackSession(
    mediaRef,
    snapshot,
    video,
    token,
    connected,
    send,
    intervalSeconds,
  );
  const {
    position,
    playing,
    captions,
    subtitleError,
    subtitleReference,
    subtitleMessage,
    error,
    blocked,
    buffering,
  } = playback.view;
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [isFullscreen, setFullscreen] = useState(false);
  const [controlsIdle, setControlsIdle] = useState(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const revealControls = useCallback(() => {
    clearTimeout(idleTimer.current);
    setControlsIdle(false);
    idleTimer.current = setTimeout(
      () => setControlsIdle(true),
      CONTROLS_IDLE_MS,
    );
  }, []);

  useEffect(() => {
    revealControls();
    return () => clearTimeout(idleTimer.current);
  }, [playing, isFullscreen, revealControls]);

  useEffect(() => {
    let wasFullscreen = false;
    function updateFullscreen() {
      const player = frame.current;
      if (!player) return;
      const fullscreen = document.fullscreenElement === player;
      if (fullscreen) player.focus({ preventScroll: true });
      else if (wasFullscreen)
        fullscreenControl.current?.focus({ preventScroll: true });
      wasFullscreen = fullscreen;
      setFullscreen(fullscreen);
    }
    document.addEventListener("fullscreenchange", updateFullscreen);
    return () =>
      document.removeEventListener("fullscreenchange", updateFullscreen);
  }, []);

  function fullscreen() {
    const player = frame.current;
    if (!player || !document.fullscreenEnabled) return;
    const exiting = document.fullscreenElement === player;
    const operation = exiting
      ? document.exitFullscreen()
      : player.requestFullscreen();
    void operation.catch((reason: unknown) => {
      if (reason instanceof DOMException)
        console.warn("Fullscreen unavailable.", reason.name);
      else console.error("Fullscreen unavailable.");
      toast.error(
        reason instanceof DOMException &&
          ["NotAllowedError", "SecurityError"].includes(reason.name)
          ? "The browser denied fullscreen access."
          : exiting
            ? "Fullscreen could not be closed."
            : "Fullscreen could not be opened.",
      );
    });
  }

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        !(event.target instanceof HTMLElement) ||
        event.target.closest(
          "input,textarea,select,button,[contenteditable],dialog",
        ) ||
        document.querySelector("dialog[open]")
      )
        return;
      const media = mediaRef.current;
      if (!media) return;
      switch (event.key.toLowerCase()) {
        case " ":
        case "k":
          playback.toggle();
          break;
        case "arrowright":
          playback.command("playback.seek", media.currentTime + 5);
          break;
        case "arrowleft":
          playback.command("playback.seek", media.currentTime - 5);
          break;
        case "arrowup":
          media.volume = Math.min(1, media.volume + 0.1);
          break;
        case "arrowdown":
          media.volume = Math.max(0, media.volume - 0.1);
          break;
        case "m":
          media.muted = !media.muted;
          break;
        case "f":
          fullscreen();
          break;
        default:
          return;
      }
      event.preventDefault();
      revealControls();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [playback, revealControls]);

  const fullscreenLabel = isFullscreen ? "Exit fullscreen" : "Fullscreen";
  const FullscreenIcon = isFullscreen ? Minimize : Maximize;
  const fullscreenButton = document.fullscreenEnabled && (
    <Button
      ref={fullscreenControl}
      onClick={fullscreen}
      title={fullscreenLabel}
    >
      <FullscreenIcon size={18} aria-hidden="true" />
      <span className="sr-only">{fullscreenLabel}</span>
    </Button>
  );

  return (
    <section className="room-player" aria-label="Video">
      <div
        className="video-player"
        ref={frame}
        tabIndex={-1}
        data-controls-idle={
          controlsIdle && (playing || isFullscreen) && !blocked && !error
        }
        data-captions={captions}
        onPointerMove={revealControls}
        onPointerDown={revealControls}
        onKeyDown={revealControls}
      >
        {/* The session binds HLS to this element after mount. */}
        <div className="video-screen">
          <video
            ref={mediaRef}
            playsInline
            disablePictureInPicture
            disableRemotePlayback
            controlsList="nodownload"
            onClick={error ? undefined : playback.toggle}
            onVolumeChange={(event) => {
              setMuted(event.currentTarget.muted);
              setVolume(event.currentTarget.volume);
            }}
          />
          {error ? (
            <div className="video-feedback">
              <p role="alert">{error}</p>
              <Button onClick={playback.retry}>Retry playback</Button>
            </div>
          ) : blocked || buffering ? (
            <p className="video-feedback" role="status">
              {blocked
                ? "Autoplay was blocked. Press Play to continue."
                : "Waiting for video data…"}
            </p>
          ) : null}
          {subtitleError && !error && (
            <p className="video-notice" role="status">
              Subtitles unavailable. {subtitleMessage} Toggle them to retry.
              {subtitleReference && " Error code: " + subtitleReference}
            </p>
          )}
        </div>

        {error ? (
          isFullscreen && (
            <div className="video-controls video-exit">{fullscreenButton}</div>
          )
        ) : (
          <div className="video-controls">
            <input
              aria-label="Seek"
              aria-valuetext={`${videoTime(position)} of ${videoTime(limit)}`}
              type="range"
              min="0"
              max={limit}
              step="0.01"
              value={position}
              disabled={hostOffline}
              onChange={(event) =>
                playback.command(
                  "playback.seek",
                  event.currentTarget.valueAsNumber,
                )
              }
            />
            <div className="room-actions">
              <Button
                onClick={playback.toggle}
                title={playing ? "Pause" : "Play"}
                disabled={hostOffline}
              >
                {playing ? (
                  <Pause size={16} aria-hidden="true" />
                ) : (
                  <Play size={16} aria-hidden="true" />
                )}
                <span className="sr-only">{playing ? "Pause" : "Play"}</span>
              </Button>
              <span className="video-time">
                {videoTime(position)} / {videoTime(limit)}
              </span>
              <Button
                title={muted ? "Unmute video" : "Mute video"}
                onClick={() => {
                  if (mediaRef.current) mediaRef.current.muted = !muted;
                }}
              >
                {muted ? (
                  <VolumeX size={16} aria-hidden="true" />
                ) : (
                  <Volume2 size={16} aria-hidden="true" />
                )}
                <span className="sr-only">
                  {muted ? "Unmute video" : "Mute video"}
                </span>
              </Button>
              <input
                className="video-volume"
                aria-label="Video volume"
                aria-valuetext={`${Math.round(volume * 100)}%`}
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={volume}
                onChange={(event) => {
                  setVolume(event.currentTarget.valueAsNumber);
                  if (mediaRef.current)
                    mediaRef.current.volume = event.currentTarget.valueAsNumber;
                }}
              />
              {video.hasSubtitles && (
                <Button
                  title="Subtitles"
                  aria-pressed={captions}
                  onClick={() => playback.setCaptions(!captions)}
                >
                  <Captions size={16} aria-hidden="true" />
                  <span className="sr-only">Subtitles</span>
                </Button>
              )}
              {!host && (
                <Button onClick={playback.syncWithHost} title="Sync with host">
                  <RefreshCw size={16} aria-hidden="true" />
                  <span className="video-sync-label">Sync with host</span>
                </Button>
              )}
              {fullscreenButton}
            </div>
          </div>
        )}
      </div>

      {host && !error && (
        <div className="video-status">
          {hostOffline ? (
            <span role="status">
              Reconnecting — playback controls are paused.
            </span>
          ) : (
            <span className="room-connected">You are the host</span>
          )}
        </div>
      )}

      {!error && (
        <details className="video-help">
          <summary>Keyboard shortcuts</summary>
          <ul>
            <li>Space or K: play or pause</li>
            <li>Left/Right arrows: seek 5 seconds</li>
            <li>Up/Down arrows: adjust volume</li>
            <li>M: mute or unmute video</li>
            <li>F: toggle fullscreen</li>
          </ul>
        </details>
      )}
    </section>
  );
}
