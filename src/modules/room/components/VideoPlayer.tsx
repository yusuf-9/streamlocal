import {
  useEffect,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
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
import { mediaPath } from "@/shared/contracts/paths";
import {
  initialPosition,
  participantTime,
  localStatus,
  videoTime,
} from "@/shared/media/playback";
import { attachCaptions, attachVideo } from "../services/video-engine";

const CONTROLS_IDLE_MS = 2_500;
const BUFFERING_TIMEOUT_MS = 20_000;

interface Props {
  snapshot: RoomSnapshot;
  video: NonNullable<RoomSnapshot["video"]>;
  token: string;
  send: (input: PlaybackInput) => void;
  connected: boolean;
  intervalSeconds: number;
}

/**
 * Keep local intent independent of transient media events. Only explicit
 * controls issue host commands. A host reaching the final frame also
 * reports completion without stopping other participants.
 */
export default function VideoPlayer({
  snapshot,
  video,
  token,
  send,
  connected,
  intervalSeconds,
}: Props) {
  const ref = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const fullscreenControl = useRef<HTMLButtonElement>(null);
  const host = snapshot.room.hostParticipantId === snapshot.selfParticipantId;
  const hostOffline = host && !connected;
  const path = mediaPath(snapshot.room.id, video.id, "");
  const limit = video.availableDurationSeconds;
  const complete = video.availability === "FULLY_AVAILABLE";
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [captions, setCaptions] = useState(false);
  const [subtitleError, setSubtitleError] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [isFullscreen, setFullscreen] = useState(false);
  const [controlsIdle, setControlsIdle] = useState(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [attempt, retry] = useState(0);
  const intent = useRef(false);
  const pendingSeek = useRef<number | null>(null);
  const initialized = useRef(false);
  const generation = useRef(0);
  const clamp = (seconds: number) => Math.max(0, Math.min(limit, seconds));
  function report() {
    const media = ref.current;
    if (!media || !initialized.current) return;
    const status = localStatus(
      intent.current,
      !media.paused && media.readyState >= 3,
      media.ended,
      complete,
    );
    setBuffering(status === "BUFFERING");
    if (!connected) return;
    send({
      type: "playback.position",
      payload: { status, positionSeconds: clamp(media.currentTime) },
    });
  }
  /**
   * WebSocket progress can precede a playlist refresh. Complete the original
   * seek once its target is seekable. Later growth must not move the viewer.
   */
  function finishPendingSeek() {
    const media = ref.current;
    const target = pendingSeek.current;
    if (!media || target === null || media.duration < target) return;
    pendingSeek.current = null;
    media.currentTime = target;
  }
  function apply(seconds: number, play: boolean) {
    const media = ref.current;
    if (!media) return;
    const id = ++generation.current;
    intent.current = play;
    setPlaying(play);
    setBlocked(false);
    pendingSeek.current = seconds > media.duration ? seconds : null;
    const available = pendingSeek.current === null ? seconds : media.duration;
    if (media.currentTime !== available) media.currentTime = available;
    if (!play) {
      media.pause();
      report();
      return;
    }
    report();
    void media.play().catch((reason: unknown) => {
      if (generation.current !== id) return;
      intent.current = false;
      setPlaying(false);
      if (reason instanceof DOMException && reason.name === "NotAllowedError")
        setBlocked(true);
      else
        setError(
          "Video could not play. Retry playback or use a compatible browser.",
        );
      report();
    });
  }
  function align() {
    const anchor = snapshot.playback;
    apply(
      initialPosition(anchor, Date.now(), limit),
      anchor.status === "PLAYING",
    );
  }
  const anchorHost = useRef(snapshot.room.hostParticipantId);
  function syncWithHost() {
    const anchor = snapshot.playback;
    const report = snapshot.participantPlaybacks.find(
      (entry) => entry.participantId === snapshot.room.hostParticipantId,
    );
    // Succession adopts the successor's position without broadcasting a
    // seek. Until their first command, the prior anchor belongs to the old host.
    if (report && anchorHost.current !== snapshot.room.hostParticipantId) {
      apply(
        report.status === "ENDED"
          ? 0
          : participantTime(report, Date.now(), limit, true),
        report.status === "PLAYING" || report.status === "BUFFERING",
      );
      return;
    }
    if (
      !report ||
      report.timestamp <= anchor.updatedAt ||
      anchor.status === "ENDED"
    ) {
      align();
      return;
    }
    apply(
      participantTime(report, Date.now(), limit, true),
      anchor.status === "PLAYING",
    );
  }
  const invalidate = useLatestEvent(() => {
    generation.current++;
  });
  const initialize = useLatestEvent(() => {
    initialized.current = true;
    align();
  });
  const offline = useRef(!connected);
  const syncCommand = useLatestEvent(() => {
    anchorHost.current = snapshot.room.hostParticipantId;
    if (
      connected &&
      initialized.current &&
      (offline.current || snapshot.playback.status !== "ENDED")
    )
      align();
    offline.current = !connected;
  });
  const sample = useLatestEvent(report);
  useEffect(() => {
    const media = ref.current!;
    const destroy = attachVideo(media, path, token, setError);
    media.addEventListener("loadedmetadata", initialize, { once: true });
    return () => {
      invalidate();
      initialized.current = false;
      pendingSeek.current = null;
      media.removeEventListener("loadedmetadata", initialize);
      destroy?.();
    };
  }, [path, token, attempt, initialize, invalidate]);
  useEffect(() => {
    syncCommand();
  }, [snapshot.playback, connected, syncCommand]);
  useEffect(() => {
    const timer = setInterval(sample, intervalSeconds * 1000);
    return () => clearInterval(timer);
  }, [intervalSeconds, sample]);
  useEffect(() => {
    if (!buffering || error) return;
    const timer = setTimeout(
      () =>
        setError(
          "Video could not load in time. Check your connection and retry.",
        ),
      BUFFERING_TIMEOUT_MS,
    );
    return () => clearTimeout(timer);
  }, [buffering, error, attempt]);
  useEffect(() => {
    if (!captions) return;
    return attachCaptions(ref.current!, path, token, () => {
      setCaptions(false);
      setSubtitleError(true);
    });
  }, [captions, path, token, attempt]);
  function command(
    type: "playback.play" | "playback.pause" | "playback.seek",
    seconds: number,
  ) {
    if (hostOffline) return;
    const positionSeconds = clamp(seconds);
    if (type === "playback.seek") setPosition(positionSeconds);
    if (host && !(blocked && type === "playback.play")) {
      if (connected) send({ type, payload: { positionSeconds } });
      return;
    }
    apply(
      positionSeconds,
      type === "playback.seek" ? intent.current : type === "playback.play",
    );
  }
  function toggle() {
    const media = ref.current!;
    command(
      playing ? "playback.pause" : "playback.play",
      media.ended ? 0 : media.currentTime,
    );
  }
  function finish() {
    if (!complete) return;
    intent.current = false;
    setPlaying(false);
    if (host && connected)
      send({ type: "playback.end", payload: { positionSeconds: limit } });
    report();
  }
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
    const operation =
      document.fullscreenElement === player
        ? document.exitFullscreen()
        : player.requestFullscreen();
    void operation.catch((error: unknown) => {
      if (error instanceof DOMException)
        console.warn("Fullscreen unavailable.", error.name);
      else console.error("Fullscreen unavailable.");
      toast.error("Fullscreen could not be opened.");
    });
  }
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
  const shortcut = useLatestEvent((event: KeyboardEvent) => {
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
    const media = ref.current!;
    switch (event.key.toLowerCase()) {
      case " ":
      case "k":
        toggle();
        break;
      case "arrowright":
        command("playback.seek", media.currentTime + 5);
        break;
      case "arrowleft":
        command("playback.seek", media.currentTime - 5);
        break;
      case "arrowup":
        media.volume = Math.min(1, volume + 0.1);
        break;
      case "arrowdown":
        media.volume = Math.max(0, volume - 0.1);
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
  });
  useEffect(() => {
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [shortcut]);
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
        <div className="video-screen">
          <video
            ref={ref}
            playsInline
            disablePictureInPicture
            disableRemotePlayback
            controlsList="nodownload"
            onClick={error ? undefined : toggle}
            onTimeUpdate={(e) =>
              setPosition(clamp(e.currentTarget.currentTime))
            }
            onDurationChange={finishPendingSeek}
            onPlaying={report}
            onPause={report}
            onSeeked={report}
            onWaiting={report}
            onEnded={finish}
            onVolumeChange={(e) => {
              setMuted(e.currentTarget.muted);
              setVolume(e.currentTarget.volume);
            }}
          />
          {error ? (
            <div className="video-feedback">
              <p role="alert">{error}</p>
              <Button
                onClick={() => {
                  setError("");
                  setBuffering(false);
                  retry(attempt + 1);
                }}
              >
                Retry playback
              </Button>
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
              Subtitles unavailable. Toggle them to retry.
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
              onChange={(e) =>
                command("playback.seek", e.currentTarget.valueAsNumber)
              }
            />
            <div className="room-actions">
              <Button
                onClick={toggle}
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
                onClick={() => (ref.current!.muted = !muted)}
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
                onChange={(e) => {
                  setVolume(e.currentTarget.valueAsNumber);
                  ref.current!.volume = e.currentTarget.valueAsNumber;
                }}
              />
              {video.hasSubtitles && (
                <Button
                  title="Subtitles"
                  aria-pressed={captions}
                  onClick={() => {
                    setSubtitleError(false);
                    setCaptions(!captions);
                  }}
                >
                  <Captions size={16} aria-hidden="true" />
                  <span className="sr-only">Subtitles</span>
                </Button>
              )}
              {!host && (
                <Button onClick={syncWithHost} title="Sync with host">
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

/**
 * Keep browser listeners installed while allowing them to read committed
 * changes in role, connectivity and available duration.
 */
function useLatestEvent<T extends unknown[]>(handler: (...args: T) => void) {
  const current = useRef(handler);
  useLayoutEffect(() => {
    current.current = handler;
  });
  return useCallback((...args: T) => current.current(...args), []);
}
