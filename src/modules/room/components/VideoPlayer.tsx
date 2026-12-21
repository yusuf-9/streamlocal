import {
  type ComponentRef,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  LoaderCircle,
  Captions,
  Maximize,
  Minimize,
  Pause,
  Play,
  RefreshCw,
} from "lucide-react";
import {
  MediaController,
  MediaControlBar,
  MediaMuteButton,
  MediaVolumeRange,
} from "media-chrome/react";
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
 * controls, keyboard shortcuts and focus. Media Chrome owns local audio controls.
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
  const frame = useRef<ComponentRef<typeof MediaController>>(null);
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
          "media-volume-range,media-mute-button,input,textarea,select,button,[contenteditable],dialog",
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
      <FullscreenIcon size={21} aria-hidden="true" />
      <span className="sr-only">{fullscreenLabel}</span>
    </Button>
  );

  return (
    <section className="room-player" aria-label="Video">
      <MediaController
        className="video-player"
        ref={frame}
        tabIndex={0}
        data-controls-idle={String(
          controlsIdle && (playing || isFullscreen) && !blocked && !error,
        )}
        onPointerMove={revealControls}
        onPointerDown={revealControls}
        onKeyDown={revealControls}
        noHotkeys
        gesturesDisabled
        noVolumePref
        noMutedPref
        noSubtitlesLangPref
        noAutohide
        autohide="-1"
      >
        <video
          ref={mediaRef}
          slot="media"
          playsInline
          disablePictureInPicture
          disableRemotePlayback
          controlsList="nodownload"
          onClick={error ? undefined : playback.toggle}
        />
        {error ? (
          <div className="video-feedback">
            <p role="alert">{error}</p>
            <Button onClick={playback.retry}>Retry playback</Button>
          </div>
        ) : blocked || buffering ? (
          <p className="video-feedback" role="status">
            {blocked ? (
              "Autoplay was blocked. Press Play to continue."
            ) : (
              <>
                <LoaderCircle
                  className="media-spinner"
                  size={36}
                  aria-hidden="true"
                />
                <span className="sr-only">Buffering</span>
              </>
            )}
          </p>
        ) : null}
        {subtitleError && !error && (
          <p className="video-notice" role="status">
            Subtitles unavailable. {subtitleMessage} Toggle them to retry.
            {subtitleReference && " Error code: " + subtitleReference}
          </p>
        )}

        {error ? (
          isFullscreen && (
            <div className="video-controls video-exit">{fullscreenButton}</div>
          )
        ) : (
          <>
            {playback.view.cueText && (
              <div className="video-captions">
                <span>{playback.view.cueText}</span>
              </div>
            )}
            <div className="video-controls">
              <SeekBar
                position={position}
                limit={limit}
                disabled={hostOffline}
                onSeek={(seconds) => playback.command("playback.seek", seconds)}
              />
              <MediaControlBar className="room-actions">
                <Button
                  className={video.hasSubtitles ? undefined : "video-play"}
                  onClick={playback.toggle}
                  title={playing ? "Pause" : "Play"}
                  disabled={hostOffline}
                >
                  {playing ? (
                    <Pause size={21} aria-hidden="true" />
                  ) : (
                    <Play size={21} aria-hidden="true" />
                  )}
                  <span className="sr-only">{playing ? "Pause" : "Play"}</span>
                </Button>
                <span className="video-time">
                  {videoTime(position)} / {videoTime(limit)}
                </span>
                <MediaMuteButton />
                <MediaVolumeRange className="video-volume" />
                {video.hasSubtitles && (
                  <Button
                    title="Subtitles"
                    aria-pressed={captions}
                    onClick={() => playback.setCaptions(!captions)}
                  >
                    <Captions size={21} aria-hidden="true" />
                    <span className="sr-only">Subtitles</span>
                  </Button>
                )}
                {!host && (
                  <Button
                    onClick={playback.syncWithHost}
                    title="Sync with host"
                  >
                    <RefreshCw size={21} aria-hidden="true" />
                    <span className="video-sync-label">Sync with host</span>
                  </Button>
                )}
                {fullscreenButton}
              </MediaControlBar>
            </div>
          </>
        )}
      </MediaController>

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

/**
 * Preview the published timeline locally. Only range changes request a seek,
 * since host commands affect everyone in the room.
 */
function SeekBar({
  position,
  limit,
  disabled,
  onSeek,
}: {
  position: number;
  limit: number;
  disabled: boolean;
  onSeek: (seconds: number) => void;
}) {
  const [preview, setPreview] = useState<number | null>(null);
  return (
    <div className="video-seek">
      {preview !== null && (
        <span
          aria-hidden="true"
          style={{ left: `clamp(40px, ${preview * 100}%, 100% - 40px)` }}
        >
          {videoTime(preview * limit)}
        </span>
      )}
      <input
        aria-label="Seek"
        style={{
          backgroundSize: `${limit ? (100 * position) / limit : 0}% 100%`,
        }}
        aria-valuetext={`${videoTime(position)} of ${videoTime(limit)}`}
        type="range"
        min="0"
        max={limit}
        step="0.01"
        value={position}
        disabled={disabled}
        onPointerMove={(event) => {
          const { left, width } = event.currentTarget.getBoundingClientRect();
          setPreview(Math.max(0, Math.min(1, (event.clientX - left) / width)));
        }}
        onPointerLeave={() => setPreview(null)}
        onPointerCancel={() => setPreview(null)}
        onChange={(event) => onSeek(event.currentTarget.valueAsNumber)}
      />
    </div>
  );
}
