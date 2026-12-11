import { useEffect, useRef, useState } from "react";
import { usePublicConfig } from "@/app/providers/public-config.context";
import { currentPlayhead, syncPlayback } from "@/shared/media/playback";
import { useRoomDependencies } from "../contexts/dependencies.context";
import { useRoomStore } from "../contexts/store.context";
import { videoErrorText } from "../messages";
import FfmpegProcessor from "../services/ffmpeg-processor";
import attachProgressivePlayback from "../services/hls-player";
import { captionsTrackSrc, type ProgressiveHls } from "../services/hls-session";
import {
  classifyStreams,
  fileFingerprint,
  loadProcessorAfterAcceptedFile,
  mediaSelectionError,
  parseProbeLog,
  type ClassifiedStream,
} from "../services/media-selection";
import {
  uploadIsSlow,
  uploadSegmentedVideo,
  type SegmentedMedia,
} from "../services/video-upload";

export interface UploadView {
  phase:
    | "idle"
    | "loading"
    | "probing"
    | "selecting"
    | "segmenting"
    | "uploading"
    | "complete"
    | "failed";
  fileName: string | null;
  fileSize: number;
  streams: ClassifiedStream[];
  selectedVideo: number | null;
  selectedAudio: number | null;
  selectedSubtitle: number | null;
  segmentProgress: number;
  currentFile: string | null;
  uploadedThroughSeconds: number;
  bytesPerSecond: number;
  retries: number;
  playbackReady: boolean;
  segmentCount: number;
  failure: { code: string; message: string } | null;
  canRetry: boolean;
}

const EMPTY_UPLOAD: UploadView = {
  phase: "idle",
  fileName: null,
  fileSize: 0,
  streams: [],
  selectedVideo: null,
  selectedAudio: null,
  selectedSubtitle: null,
  segmentProgress: 0,
  currentFile: null,
  uploadedThroughSeconds: 0,
  bytesPerSecond: 0,
  retries: 0,
  playbackReady: false,
  segmentCount: 0,
  failure: null,
  canRetry: false,
};

function ignoreAbort(error: unknown): void {
  if (error instanceof Error && error.name === "AbortError") return;
  console.error("[video-stage] Browser rejected video.play().", error);
}

/** Upload orchestration and shared playback for the room video stage. */
export default function useRoomVideo(roomId: string) {
  const { api, socket } = useRoomDependencies();
  const config = usePublicConfig();
  const snapshot = useRoomStore((state) => state.snapshot);
  const videoError = useRoomStore((state) => state.videoError);
  const setVideoError = useRoomStore((state) => state.setVideoError);
  const setUploadActive = useRoomStore((state) => state.setUploadActive);
  const video = snapshot?.video ?? null;
  const playback = video?.playback ?? null;
  const isHost = snapshot
    ? snapshot.selfParticipantId === snapshot.hostParticipantId
    : false;

  const mediaRef = useRef<HTMLVideoElement | null>(null);
  const trackRef = useRef<HTMLTrackElement | null>(null);
  const playerRef = useRef<ProgressiveHls | null>(null);
  const playerKeyRef = useRef<string | null>(null);
  const processorRef = useRef<FfmpegProcessor | null>(null);
  const fileRef = useRef<File | null>(null);
  const segmentedRef = useRef<SegmentedMedia | null>(null);
  const resumeVideoIdRef = useRef<string | null>(null);
  const stallRef = useRef(false);
  const wasStalledRef = useRef(false);
  const bufferingRef = useRef(false);
  const suppressHostEventsUntilRef = useRef(0);

  const [upload, setUpload] = useState<UploadView>(EMPTY_UPLOAD);
  const [playerMessage, setPlayerMessage] = useState<string | null>(null);
  const [subtitleVisible, setSubtitleVisible] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const videoId = video?.id ?? null;
  const livePlaylistUrl = video?.livePlaylistUrl ?? "";
  const playlistReady = (video?.uploadedThroughSeconds ?? 0) > 0;
  const playbackStatus = video?.playback.status ?? "idle";
  const captionsUrl = video?.captionsUrl ?? null;
  const token = api.getRoomToken(roomId);
  const captionsSrc =
    captionsUrl && token
      ? captionsTrackSrc(captionsUrl, token, window.location.origin)
      : null;

  useEffect(() => {
    if (
      !videoId ||
      !livePlaylistUrl ||
      !playlistReady ||
      playbackStatus === "idle"
    )
      return;
    const element = mediaRef.current;
    if (!element) return;
    const key = `${videoId}:${livePlaylistUrl}`;
    if (playerKeyRef.current === key) return;
    suppressHostEventsUntilRef.current = Date.now() + 1_500;
    const started = attachProgressivePlayback({
      livePlaylistUrl,
      playlistReady,
      video: element,
      previous: playerRef.current,
      readToken: () => api.getRoomToken(roomId),
    });
    playerRef.current = started.player;
    playerKeyRef.current = started.player ? key : null;
    setPlayerMessage(started.message);
  }, [api, livePlaylistUrl, playbackStatus, playlistReady, roomId, videoId]);

  useEffect(() => {
    return () => {
      playerRef.current?.destroy();
      playerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const element = mediaRef.current;
    if (!playback || !element) return;
    if (playback.status === "playing") {
      if (element.paused) {
        suppressHostEventsUntilRef.current = Date.now() + 1_500;
        const target = currentPlayhead(playback, Date.now());
        if (Math.abs(element.currentTime - target) > 0.5) {
          element.currentTime = target;
        }
        void element.play().catch(ignoreAbort);
      }
    } else if (
      playback.status === "paused" ||
      playback.status === "waiting-for-upload"
    ) {
      suppressHostEventsUntilRef.current = Date.now() + 1_500;
      element.pause();
      if (
        playback.status === "paused" &&
        Math.abs(element.currentTime - playback.positionSeconds) > 0.5
      ) {
        element.currentTime = playback.positionSeconds;
      }
    }
  }, [playback]);

  useEffect(() => {
    if (!playback || playback.status !== "playing") return;
    const timer = window.setInterval(() => {
      const element = mediaRef.current;
      if (!element) return;
      const transition = syncPlayback({
        localPositionSeconds: element.currentTime,
        localPaused: element.paused,
        stalled: stallRef.current,
        wasStalled: wasStalledRef.current,
        playback,
        now: Date.now(),
      });
      if (transition.type === "play") {
        suppressHostEventsUntilRef.current = Date.now() + 1_500;
        if (Math.abs(element.currentTime - transition.positionSeconds) > 0.5) {
          element.currentTime = transition.positionSeconds;
        }
        void element.play().catch(ignoreAbort);
      } else if (transition.type === "pause") {
        suppressHostEventsUntilRef.current = Date.now() + 1_500;
        element.pause();
      } else if (transition.type === "nudge" || transition.type === "seek") {
        suppressHostEventsUntilRef.current = Date.now() + 1_500;
        element.currentTime = transition.positionSeconds;
      }
      if (!stallRef.current && wasStalledRef.current) {
        wasStalledRef.current = false;
      }
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [playback]);

  useEffect(() => {
    const track = trackRef.current?.track;
    if (track) track.mode = subtitleVisible ? "showing" : "disabled";
  }, [subtitleVisible, captionsSrc, videoId]);

  useEffect(() => {
    if (!video?.hostDisconnectedDeadline) return;
    const timer = window.setInterval(() => setNowTick(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [video?.hostDisconnectedDeadline]);

  useEffect(() => {
    if (!isHost && !video) bufferingRef.current = false;
  }, [isHost, video]);

  async function selectFile(file: File): Promise<void> {
    if (!config) {
      setUpload({
        ...EMPTY_UPLOAD,
        phase: "failed",
        fileName: file.name,
        fileSize: file.size,
        failure: {
          code: "CONFIG_UNAVAILABLE",
          message: "Upload limits could not be loaded. Try again shortly.",
        },
      });
      return;
    }
    setVideoError(null);
    resumeVideoIdRef.current = null;
    segmentedRef.current = null;
    fileRef.current = null;
    setUpload({
      ...EMPTY_UPLOAD,
      phase: "loading",
      fileName: file.name,
      fileSize: file.size,
    });

    const processor = processorRef.current ?? new FfmpegProcessor();
    processorRef.current = processor;
    try {
      const accepted = await loadProcessorAfterAcceptedFile(
        file.size,
        config.maxUploadBytes,
        processor,
      );
      if (!accepted.ok) {
        setUpload({
          ...EMPTY_UPLOAD,
          phase: "failed",
          fileName: file.name,
          fileSize: file.size,
          failure: { code: accepted.code, message: accepted.message },
        });
        return;
      }
      setUpload((current) => ({ ...current, phase: "probing" }));
      fileRef.current = file;
      const streams = classifyStreams(
        parseProbeLog(await processor.probe(file)),
      );
      const problem = mediaSelectionError(streams);
      if (problem) {
        setUpload({
          ...EMPTY_UPLOAD,
          phase: "failed",
          fileName: file.name,
          fileSize: file.size,
          streams,
          failure: { code: "MEDIA_UNSUPPORTED", message: problem },
        });
        return;
      }
      const firstVideo = streams.find(
        (stream) => stream.kind === "video" && stream.selectable,
      );
      const firstAudio = streams.find(
        (stream) => stream.kind === "audio" && stream.selectable,
      );
      setUpload({
        ...EMPTY_UPLOAD,
        phase: "selecting",
        fileName: file.name,
        fileSize: file.size,
        streams,
        selectedVideo: firstVideo?.index ?? null,
        selectedAudio: firstAudio?.index ?? null,
      });
    } catch (error) {
      fileRef.current = null;
      setUpload({
        ...EMPTY_UPLOAD,
        phase: "failed",
        fileName: file.name,
        fileSize: file.size,
        failure: {
          code: "FFMPEG_FAILED",
          message:
            error instanceof Error
              ? error.message
              : "The file could not be read.",
        },
      });
    }
  }

  function setSelection(
    field: "selectedVideo" | "selectedAudio" | "selectedSubtitle",
    value: number | null,
  ): void {
    setUpload((current) => ({ ...current, [field]: value }));
  }

  async function startUpload(): Promise<void> {
    const file = fileRef.current;
    const processor = processorRef.current;
    if (
      !file ||
      !processor ||
      !config ||
      upload.selectedVideo === null ||
      upload.selectedAudio === null
    ) {
      return;
    }
    setVideoError(null);
    setUploadActive(true);
    setUpload((current) => ({
      ...current,
      phase: "segmenting",
      segmentProgress: 0,
      currentFile: null,
      failure: null,
      canRetry: false,
    }));
    try {
      const fingerprint = await fileFingerprint(file);
      const segmented = await processor.segment(
        file,
        {
          video: upload.selectedVideo,
          audio: upload.selectedAudio,
          subtitle: upload.selectedSubtitle,
        },
        (ratio) =>
          setUpload((current) => ({
            ...current,
            segmentProgress: ratio,
          })),
      );
      const media: SegmentedMedia = {
        originalName: file.name,
        inputSizeBytes: file.size,
        fingerprint,
        selectedVideoStream: upload.selectedVideo,
        selectedAudioStream: upload.selectedAudio,
        selectedSubtitleStream: upload.selectedSubtitle,
        files: segmented.files,
      };
      segmentedRef.current = media;
      const resumeId =
        video?.status === "uploading" && video.originalName === file.name
          ? video.id
          : null;
      await runUpload(media, resumeId);
    } catch (error) {
      setUploadActive(false);
      const message =
        error instanceof Error
          ? error.message
          : "The file could not be prepared for playback.";
      setVideoError(message);
      setUpload((current) => ({
        ...current,
        phase: "failed",
        failure: { code: "SEGMENT_FAILED", message },
        canRetry: false,
      }));
    }
  }

  async function runUpload(
    media: SegmentedMedia,
    resumeVideoId: string | null,
  ): Promise<void> {
    if (!config) return;
    resumeVideoIdRef.current = resumeVideoId;
    setUpload((current) => ({
      ...current,
      phase: "uploading",
      segmentCount: media.files.filter((file) => file.name.startsWith("seg_"))
        .length,
      failure: null,
      canRetry: false,
    }));
    const result = await uploadSegmentedVideo({
      media,
      roomId,
      resumeVideoId,
      startupBufferSeconds: config.uploadStartBufferSeconds,
      ports: {
        create: (body) => api.createVideo(roomId, body),
        resume: (videoId, fingerprint) =>
          api.resumeVideo(roomId, videoId, fingerprint),
        progress: (videoId, playlist) =>
          api.postVideoPlaylist(roomId, videoId, "progress", playlist),
        complete: (videoId, playlist) =>
          api.postVideoPlaylist(roomId, videoId, "complete", playlist),
        put: (url, body, contentType) =>
          api.putSignedObject(url, body, contentType),
      },
      now: () => Date.now(),
      onProgress: (progress) => {
        resumeVideoIdRef.current = progress.videoId;
        setUpload((current) => ({
          ...current,
          phase: "uploading",
          currentFile: progress.currentFile,
          uploadedThroughSeconds: progress.uploadedThroughSeconds,
          bytesPerSecond: progress.bytesPerSecond,
          retries: progress.retries,
          playbackReady: progress.playbackReady,
        }));
      },
    });

    if ("code" in result) {
      resumeVideoIdRef.current = result.videoId;
      setUploadActive(false);
      const message = videoErrorText(result.code, result.message);
      setVideoError(message);
      setUpload((current) => ({
        ...current,
        phase: "failed",
        failure: { code: result.code, message },
        canRetry: Boolean(segmentedRef.current),
      }));
      return;
    }

    setUploadActive(false);
    setUpload((current) => ({
      ...current,
      phase: "complete",
      playbackReady: true,
      failure: null,
      canRetry: false,
    }));
  }

  function retryUpload(): void {
    const media = segmentedRef.current;
    if (!media) return;
    void runUpload(media, resumeVideoIdRef.current);
  }

  function resetSelection(): void {
    segmentedRef.current = null;
    resumeVideoIdRef.current = null;
    fileRef.current = null;
    setVideoError(null);
    setUpload(EMPTY_UPLOAD);
  }

  function handleWaiting(): void {
    stallRef.current = true;
    wasStalledRef.current = true;
    if (!isHost && !bufferingRef.current) {
      bufferingRef.current = true;
      socket.reportBuffering(true);
    }
  }

  function handlePlaying(): void {
    stallRef.current = false;
    if (!isHost && bufferingRef.current) {
      bufferingRef.current = false;
      socket.reportBuffering(false);
    }
  }

  /** Native player: a local viewer pause/stall never changes the room. */
  function handlePlay(): void {
    if (!isHost) {
      if (!video || video.playback.status !== "playing") {
        mediaRef.current?.pause();
        if (mediaRef.current && video) {
          mediaRef.current.currentTime = video.playback.positionSeconds;
        }
      }
      return;
    }
    if (Date.now() < suppressHostEventsUntilRef.current) return;
    if (!video || video.playback.status === "waiting-for-upload") {
      mediaRef.current?.pause();
      suppressHostEventsUntilRef.current = Date.now() + 1_500;
      return;
    }
    socket.playVideo();
  }

  function handlePause(): void {
    if (!isHost) {
      if (bufferingRef.current) {
        bufferingRef.current = false;
        socket.reportBuffering(false);
      }
      return;
    }
    if (Date.now() < suppressHostEventsUntilRef.current) return;
    if (!video || video.playback.status === "waiting-for-upload") return;
    socket.pauseVideo();
  }

  function handleSeeked(): void {
    const element = mediaRef.current;
    if (!element || !video) return;
    if (!isHost) {
      // Viewers can scrub locally only while the room is playing; the drift
      // loop owns the position and the host keeps the shared playhead.
      if (video.playback.status !== "playing") {
        suppressHostEventsUntilRef.current = Date.now() + 1_500;
        element.currentTime = video.playback.positionSeconds;
      }
      return;
    }
    if (Date.now() < suppressHostEventsUntilRef.current) return;
    if (element.currentTime > video.uploadedThroughSeconds) {
      element.currentTime = Math.max(0, video.uploadedThroughSeconds);
      setVideoError(videoErrorText("SEEK_OUT_OF_RANGE"));
      suppressHostEventsUntilRef.current = Date.now() + 1_500;
      return;
    }
    socket.seekVideo(element.currentTime);
  }

  function toggleSubtitles(): void {
    setSubtitleVisible((visible) => !visible);
  }

  const media = segmentedRef.current;
  const uploadDuration =
    media?.files
      .filter((file) => file.name.startsWith("seg_"))
      .reduce((total, file) => total + file.duration, 0) ?? 0;
  const uploadSlow =
    upload.phase === "uploading" &&
    media !== null &&
    uploadIsSlow(upload.bytesPerSecond, media.inputSizeBytes, uploadDuration);
  const hostDisconnectedSeconds = video?.hostDisconnectedDeadline
    ? Math.max(0, Math.ceil((video.hostDisconnectedDeadline - nowTick) / 1_000))
    : null;
  const bufferingNames =
    video?.bufferingParticipantIds
      .map(
        (id) =>
          snapshot?.participants.find((participant) => participant.id === id)
            ?.displayName,
      )
      .filter((name): name is string => Boolean(name)) ?? [];

  return {
    isHost,
    video,
    videoError,
    configAvailable: config !== null,
    upload,
    selectFile,
    setSelection,
    startUpload,
    retryUpload,
    resetSelection,
    mediaRef,
    trackRef,
    playerMessage,
    subtitleVisible,
    toggleSubtitles,
    captionsSrc,
    handleWaiting,
    handlePlaying,
    handlePlay,
    handlePause,
    handleSeeked,
    uploadSlow,
    hostDisconnectedSeconds,
    bufferingNames,
  };
}
