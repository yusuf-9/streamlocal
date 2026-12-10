import Hls, { type Hls as HlsInstance } from "hls.js";
import { useRoomStore } from "../store/room-store";
import { RoomManager } from "./room-manager";

/** Owns the player element, HLS lifecycle, local subtitle track, and host sync events. */
export class PlaybackController {
  private hls: HlsInstance | null = null;
  private video: HTMLVideoElement | null = null;
  private applyingRemoteState = false;
  private subtitlesEnabled = false;
  private readonly onPlay = () => this.publishPlayback("play");
  private readonly onPause = () => this.publishPlayback("pause");
  private readonly onSeek = () => this.publishPlayback("seek");

  constructor(private readonly roomManager: RoomManager) {}

  attach(video: HTMLVideoElement): void {
    this.video = video;
    video.addEventListener("play", this.onPlay);
    video.addEventListener("pause", this.onPause);
    video.addEventListener("seeked", this.onSeek);
    this.loadCurrentVideo();
  }

  sync(position: number, state: string): void {
    if (!this.video || !Number.isFinite(position)) return;
    this.applyingRemoteState = true;
    const drift = Math.abs(this.video.currentTime - position);
    if (drift > 2.5) this.video.currentTime = position;
    if (state === "playing" && this.video.paused) void this.video.play().catch(() => undefined);
    if ((state === "paused" || state === "waiting-for-upload") && !this.video.paused) this.video.pause();
    window.setTimeout(() => { this.applyingRemoteState = false; }, 50);
  }

  loadCurrentVideo(): void {
    if (!this.video) return;
    const room = useRoomStore.getState().room;
    const playlist = room?.video?.livePlaylistUrl;
    this.destroyHls();
    this.video.querySelectorAll("track[data-streamlocal]").forEach((track) => track.remove());
    if (!playlist) {
      this.video.removeAttribute("src");
      this.video.load();
      return;
    }
    this.video.controls = room?.participants.some((person) => person.id === useRoomStore.getState().participantId && person.role === "host") ?? false;
    this.video.crossOrigin = "anonymous";
    if (room.video?.hasSubtitles) {
      const track = document.createElement("track");
      track.kind = "subtitles";
      track.label = "Subtitles";
      track.srclang = "en";
      track.src = `/media/${room.id}/${room.video.id}/captions.vtt`;
      track.dataset.streamlocal = "true";
      this.video.append(track);
      track.track.mode = this.subtitlesEnabled ? "showing" : "disabled";
    }
    if (Hls.isSupported()) {
      this.hls = new Hls({ enableWorker: true, lowLatencyMode: false, backBufferLength: 30 });
      this.hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) useRoomStore.getState().setError(`Video playback paused: ${data.details.replaceAll("_", " ")}.`);
      });
      this.hls.loadSource(playlist);
      this.hls.attachMedia(this.video);
    } else if (this.video.canPlayType("application/vnd.apple.mpegurl")) {
      this.video.src = playlist;
    } else {
      useRoomStore.getState().setError("This browser cannot play HLS video. Try a current version of Safari, Chrome, or Firefox.");
    }
  }

  setSubtitleEnabled(enabled: boolean): void {
    this.subtitlesEnabled = enabled;
    const track = this.video?.querySelector<HTMLTrackElement>("track[data-streamlocal]")?.track;
    if (track) track.mode = enabled ? "showing" : "disabled";
  }

  async togglePlayback(): Promise<void> {
    if (!this.video) return;
    if (this.video.paused) await this.video.play();
    else this.video.pause();
  }

  seek(position: number): void {
    if (!this.video) return;
    const max = useRoomStore.getState().room?.video?.uploadedThrough ?? 0;
    this.video.currentTime = Math.min(Math.max(0, position), max);
  }

  setMovieVolume(volume: number): void {
    if (this.video) this.video.volume = Math.min(1, Math.max(0, volume));
  }

  dispose(): void {
    if (this.video) {
      this.video.removeEventListener("play", this.onPlay);
      this.video.removeEventListener("pause", this.onPause);
      this.video.removeEventListener("seeked", this.onSeek);
    }
    this.destroyHls();
    this.video = null;
  }

  private publishPlayback(action: "play" | "pause" | "seek"): void {
    if (!this.video || this.applyingRemoteState) return;
    const room = useRoomStore.getState().room;
    const participantId = useRoomStore.getState().participantId;
    if (!room?.participants.some((person) => person.id === participantId && person.role === "host")) return;
    this.roomManager.sendPlayback(action, this.video.currentTime);
  }

  private destroyHls(): void {
    this.hls?.destroy();
    this.hls = null;
  }
}
