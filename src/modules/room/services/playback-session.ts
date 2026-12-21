import { mediaFailure } from "./media-failure";
import { reportError, withReference } from "@/common/services/error-reporting";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import type { PlaybackInput } from "@/shared/contracts/realtime";
import {
  initialPosition,
  localStatus,
  participantTime,
} from "@/shared/media/playback";
import { attachCaptions, attachVideo } from "./video-engine";

const BUFFERING_TIMEOUT_MS = 20_000;

/**
 * Presentation state for one mounted video. React renders these values and
 * does not keep a second copy of playback intent or media errors.
 */
export interface PlaybackView {
  position: number;
  playing: boolean;
  captions: boolean;
  cueText?: string;
  subtitleError: boolean;
  subtitleReference?: string;
  subtitleMessage?: string;
  error: string;
  blocked: boolean;
  buffering: boolean;
}

interface PlaybackSessionOptions {
  path: string;
  token: string;
  intervalSeconds: number;
  clock: () => number;
  send: (input: PlaybackInput) => void;
  onView: (view: PlaybackView) => void;
}

interface PlaybackContext {
  snapshot: RoomSnapshot;
  video: NonNullable<RoomSnapshot["video"]>;
  connected: boolean;
}

const INITIAL_VIEW: PlaybackView = {
  position: 0,
  playing: false,
  captions: false,
  subtitleError: false,
  error: "",
  blocked: false,
  buffering: false,
};

/**
 * Owns host commands, local viewer actions, synchronization, unfinished
 * seeks, playback reporting, stale play promises and media adapter cleanup
 * for one mounted video. React binds the element and renders the emitted
 * view. Disposal ignores later media callbacks and adapter failures.
 */
export class PlaybackSession {
  private context: PlaybackContext | null = null;
  private media: HTMLVideoElement | null = null;
  private engineCleanup: (() => void) | undefined;
  private captionsCleanup: (() => void) | undefined;
  private reportTimer: ReturnType<typeof setInterval> | undefined;
  private bufferingTimer: ReturnType<typeof setTimeout> | undefined;
  private pendingSeek: number | null = null;
  private generation = 0;
  private attachmentGeneration = 0;
  private initialized = false;
  private offline = true;
  private intent = false;
  private disposed = false;
  private anchorHost: string | null = null;
  private view: PlaybackView = { ...INITIAL_VIEW };

  constructor(private readonly options: PlaybackSessionOptions) {}

  /**
   * Replaces the room projection used by commands, reports and manual sync.
   * Authoritative realignment stays in `reconcile` so a host-only succession
   * does not move independent playback.
   */
  update(context: PlaybackContext): void {
    this.context = context;
    if (this.anchorHost === null)
      this.anchorHost = context.snapshot.room.hostParticipantId;
  }

  /**
   * Binds the video element, attaches authenticated HLS and starts periodic
   * reports. Calling attach after disposal starts a fresh attachment.
   */
  attach(media: HTMLVideoElement): void {
    this.detachMedia();
    this.disposed = false;
    this.media = media;
    this.offline = !(this.context?.connected ?? true);
    const attachmentGeneration = this.attachmentGeneration;
    media.addEventListener("loadedmetadata", this.initialize, { once: true });
    media.addEventListener("durationchange", this.finishPendingSeek);
    media.addEventListener("timeupdate", this.publishPosition);
    media.addEventListener("playing", this.report);
    media.addEventListener("pause", this.report);
    media.addEventListener("seeked", this.report);
    media.addEventListener("waiting", this.report);
    media.addEventListener("ended", this.finish);
    this.engineCleanup = attachVideo(
      media,
      this.options.path,
      this.options.token,
      (message) => {
        if (
          this.disposed ||
          this.media !== media ||
          this.attachmentGeneration !== attachmentGeneration
        )
          return;
        this.patchView({ error: message });
      },
    );
    this.reportTimer = setInterval(
      this.report,
      this.options.intervalSeconds * 1000,
    );
    if (this.view.captions) this.setCaptions(true);
  }

  /**
   * Applies reconnect and authoritative playback changes after React commits
   * a new snapshot or connection state.
   */
  reconcile(): void {
    if (this.disposed || !this.context) return;
    this.anchorHost = this.context.snapshot.room.hostParticipantId;
    if (
      this.context.connected &&
      this.initialized &&
      (this.offline || this.context.snapshot.playback.status !== "ENDED")
    )
      this.align();
    this.offline = !this.context.connected;
  }

  /**
   * Executes a host command or the equivalent viewer-local action. Host
   * play, pause and seek stay on the websocket until the room snapshot
   * returns. Seek is clamped to the published duration.
   */
  command(
    type: "playback.play" | "playback.pause" | "playback.seek",
    seconds: number,
  ): void {
    if (this.disposed || !this.media || !this.context) return;
    if (this.hostOffline()) return;
    const positionSeconds = this.clamp(seconds);
    if (type === "playback.seek") this.patchView({ position: positionSeconds });
    if (this.isHost() && !(this.view.blocked && type === "playback.play")) {
      if (this.context.connected)
        this.options.send({
          type,
          payload: { videoId: this.context.video.id, positionSeconds },
        });
      return;
    }
    this.apply(
      positionSeconds,
      type === "playback.seek" ? this.intent : type === "playback.play",
    );
  }

  /** Toggles local or host playback from the current playhead. */
  toggle(): void {
    const media = this.media;
    if (!media) return;
    this.command(
      this.view.playing ? "playback.pause" : "playback.play",
      media.ended ? 0 : media.currentTime,
    );
  }

  /**
   * Manually aligns a viewer to the latest host report. Succession adopts
   * the successor's last sample until that participant issues a command.
   */
  syncWithHost(): void {
    if (this.disposed || !this.media || !this.context) return;
    const { playback, room } = this.context.snapshot;
    const report = this.context.snapshot.participantPlaybacks.find(
      (entry) => entry.participantId === room.hostParticipantId,
    );
    if (report && this.anchorHost !== room.hostParticipantId) {
      this.apply(
        report.status === "ENDED"
          ? 0
          : participantTime(report, this.options.clock(), this.limit(), true),
        report.status === "PLAYING" || report.status === "BUFFERING",
      );
      return;
    }
    if (
      !report ||
      report.timestamp <= playback.updatedAt ||
      playback.status === "ENDED"
    ) {
      this.align();
      return;
    }
    this.apply(
      participantTime(report, this.options.clock(), this.limit(), true),
      playback.status === "PLAYING",
    );
  }

  /**
   * Loads or removes local captions. Subtitle failure disables captions
   * without interrupting video playback.
   */
  setCaptions(enabled: boolean): void {
    if (this.disposed) return;
    this.captionsCleanup?.();
    this.captionsCleanup = undefined;
    if (!enabled || !this.media) {
      this.patchView({
        captions: false,
        cueText: undefined,
        subtitleError: false,
      });
      return;
    }
    this.patchView({
      captions: true,
      cueText: undefined,
      subtitleError: false,
    });
    this.captionsCleanup = attachCaptions(
      this.media,
      this.options.path,
      this.options.token,
      (subtitleReference, subtitleMessage) => {
        if (this.disposed) return;
        this.captionsCleanup?.();
        this.captionsCleanup = undefined;
        this.patchView({
          captions: false,
          cueText: undefined,
          subtitleError: true,
          subtitleReference,
          subtitleMessage,
        });
      },
      (cueText) => this.patchView({ cueText }),
    );
  }

  /**
   * Clears a playback error and reattaches media adapters on the same
   * element. Stale failures from the previous attachment are ignored.
   */
  retry(): void {
    const media = this.media;
    if (!media) return;
    this.patchView({ error: "", buffering: false });
    this.attach(media);
  }

  /** Reports local playback without sending a host command. */
  report = (): void => {
    const media = this.media;
    const context = this.context;
    if (!media || !context || !this.initialized || this.disposed) return;
    const status = localStatus(
      this.intent,
      !media.paused && media.readyState >= 3,
      media.ended,
      context.video.availability === "FULLY_AVAILABLE",
    );
    this.setBuffering(status === "BUFFERING");
    if (!context.connected) return;
    this.options.send({
      type: "playback.position",
      payload: {
        videoId: context.video.id,
        status,
        positionSeconds: this.clamp(media.currentTime),
      },
    });
  };

  /**
   * Records a completed file. An incomplete playlist that runs out of data
   * is a stall, never a room end.
   */
  finish = (): void => {
    const context = this.context;
    if (!context || this.disposed) return;
    if (context.video.availability !== "FULLY_AVAILABLE") return;
    this.intent = false;
    this.patchView({ playing: false });
    if (this.isHost() && context.connected)
      this.options.send({
        type: "playback.end",
        payload: { videoId: context.video.id, positionSeconds: this.limit() },
      });
    this.report();
  };

  /**
   * Tears down timers, listeners and adapter resources. Safe to call more
   * than once. Later play promises and adapter failures are ignored.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detachMedia();
    this.captionsCleanup?.();
    this.captionsCleanup = undefined;
    this.clearBufferingTimer();
  }

  private initialize = (): void => {
    if (this.disposed) return;
    this.initialized = true;
    this.align();
  };

  /**
   * Completes the original seek once its target is seekable. Later playlist
   * growth must not move the viewer.
   */
  private finishPendingSeek = (): void => {
    const media = this.media;
    const target = this.pendingSeek;
    if (!media || this.disposed || target === null || media.duration < target)
      return;
    this.pendingSeek = null;
    media.currentTime = target;
  };

  private publishPosition = (): void => {
    const media = this.media;
    if (!media || this.disposed) return;
    this.patchView({ position: this.clamp(media.currentTime) });
  };

  private align(): void {
    const context = this.context;
    if (!context) return;
    this.apply(
      initialPosition(
        context.snapshot.playback,
        this.options.clock(),
        this.limit(),
      ),
      context.snapshot.playback.status === "PLAYING",
    );
  }

  private apply(seconds: number, play: boolean): void {
    const media = this.media;
    if (!media || this.disposed) return;
    const id = ++this.generation;
    this.intent = play;
    this.patchView({ playing: play, blocked: false });
    this.pendingSeek = seconds > media.duration ? seconds : null;
    const available = this.pendingSeek === null ? seconds : media.duration;
    if (media.currentTime !== available) media.currentTime = available;
    if (!play) {
      media.pause();
      this.report();
      return;
    }
    this.report();
    void media.play().catch((reason: unknown) => {
      if (this.disposed || this.generation !== id) return;
      this.intent = false;
      this.patchView({ playing: false });
      const reference = reportError("play", reason);
      if (reason instanceof DOMException && reason.name === "NotAllowedError")
        this.patchView({ blocked: true });
      else
        this.patchView({
          error: withReference(
            mediaFailure(
              reason,
              "Video could not play. Retry playback or use a compatible browser.",
            ),
            reference,
          ),
        });
      this.report();
    });
  }

  private detachMedia(): void {
    this.generation++;
    this.attachmentGeneration++;
    if (this.reportTimer !== undefined) clearInterval(this.reportTimer);
    this.reportTimer = undefined;
    this.clearBufferingTimer();
    if (this.media) {
      this.media.removeEventListener("loadedmetadata", this.initialize);
      this.media.removeEventListener("durationchange", this.finishPendingSeek);
      this.media.removeEventListener("timeupdate", this.publishPosition);
      this.media.removeEventListener("playing", this.report);
      this.media.removeEventListener("pause", this.report);
      this.media.removeEventListener("seeked", this.report);
      this.media.removeEventListener("waiting", this.report);
      this.media.removeEventListener("ended", this.finish);
    }
    this.media = null;
    this.initialized = false;
    this.pendingSeek = null;
    this.engineCleanup?.();
    this.engineCleanup = undefined;
  }

  private setBuffering(buffering: boolean): void {
    if (this.view.buffering === buffering) {
      if (!buffering) this.clearBufferingTimer();
      return;
    }
    this.patchView({ buffering });
    this.clearBufferingTimer();
    if (!buffering || this.view.error) return;
    this.bufferingTimer = setTimeout(() => {
      if (this.disposed) return;
      this.patchView({
        error: withReference(
          "Video could not load in time. Check your connection and retry.",
          reportError("buffer"),
        ),
      });
    }, BUFFERING_TIMEOUT_MS);
  }

  private clearBufferingTimer(): void {
    if (this.bufferingTimer === undefined) return;
    clearTimeout(this.bufferingTimer);
    this.bufferingTimer = undefined;
  }

  private patchView(update: Partial<PlaybackView>): void {
    if (this.disposed) return;
    this.view = { ...this.view, ...update };
    this.options.onView(this.view);
    if (update.error) this.clearBufferingTimer();
  }

  private isHost(): boolean {
    const snapshot = this.context?.snapshot;
    return snapshot?.room.hostParticipantId === snapshot?.selfParticipantId;
  }

  private hostOffline(): boolean {
    return this.isHost() && !(this.context?.connected ?? false);
  }

  private limit(): number {
    return this.context?.video.availableDurationSeconds ?? 0;
  }

  private clamp(seconds: number): number {
    return Math.max(0, Math.min(this.limit(), seconds));
  }
}
