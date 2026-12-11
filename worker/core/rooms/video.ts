import { z } from "zod";
import {
  EVENTS,
  PROTOCOL_VERSION,
  type ServerToClientMessage,
} from "../../../src/shared/ws";
import {
  roomPlaybackSchema,
  type CreateVideoRequest,
  type RoomPlayback,
  type RoomVideo as RoomVideoView,
  type SignedMediaFile,
} from "../../../src/shared/rest";
import {
  checkPlaylistText,
  declaredFilesError,
  livePlaylistPath,
  mediaContentType,
  objectKey,
  roomPrefix,
  stableMediaPath,
  videoPrefix,
} from "../../../src/shared/media";
import CustomError from "../../utility-types/error";
import type { PrivateObjectStorage } from "../../services/r2-storage";
import type ParticipantDirectory from "./directory";
import type { RoomParticipant } from "./records";
import {
  allSegmentsUploaded,
  currentPosition,
  durationSeconds,
  segmentFiles,
  transitionPlayback,
  uploadedThroughSeconds,
  watermarkDeadline,
  type StoredMediaFile,
} from "./video-playback";

const VIDEO_RECORD_ID = "video";
const VIDEO_RECORD_TYPE = "video";
const PLAYLIST_TYPE = "application/vnd.apple.mpegurl";

const storedVideoSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["uploading", "complete"]),
  originalName: z.string(),
  inputSizeBytes: z.number(),
  fingerprint: z.string(),
  selectedVideoStream: z.number(),
  selectedAudioStream: z.number(),
  selectedSubtitleStream: z.number().nullable(),
  files: z.array(
    z.object({
      name: z.string(),
      duration: z.number(),
      contentType: z.string(),
      uploaded: z.boolean(),
    }),
  ),
  playback: roomPlaybackSchema,
  playbackStarted: z.boolean(),
  bufferingParticipantIds: z.array(z.string().uuid()),
  hostDisconnectedDeadline: z.number().nullable(),
});

type StoredVideo = z.infer<typeof storedVideoSchema>;

/** Authoritative upload and shared playback for the one video in a room. */
export default class RoomVideo {
  constructor(
    private readonly directory: ParticipantDirectory,
    private readonly storage: PrivateObjectStorage,
  ) {}

  public view(): RoomVideoView | null {
    const video = this.read();
    if (!video) return null;
    const roomId = this.roomId();
    return {
      id: video.id,
      status: video.status,
      originalName: video.originalName,
      durationSeconds: durationSeconds(video.files),
      uploadedThroughSeconds: uploadedThroughSeconds(video.files),
      segmentCount: segmentFiles(video.files).length,
      uploadedSegments: segmentFiles(video.files).filter(
        (file) => file.uploaded,
      ).length,
      subtitleAvailable: video.files.some(
        (file) => file.name === "captions.vtt" && file.uploaded,
      ),
      livePlaylistUrl: livePlaylistPath(roomId, video.id),
      captionsUrl: video.files.some((file) => file.name === "captions.vtt")
        ? stableMediaPath(roomId, video.id, "captions.vtt")
        : null,
      playback: video.playback,
      bufferingParticipantIds: video.bufferingParticipantIds,
      hostDisconnectedDeadline: video.hostDisconnectedDeadline,
    };
  }

  public deadlines(): number[] {
    const video = this.read();
    if (!video) return [];
    return watermarkDeadline({
      playback: video.playback,
      files: video.files,
      status: video.status,
      now: this.directory.clock(),
      lowWatermarkSeconds: this.directory.config.app.uploadLowWatermarkSeconds,
      hostDisconnectedDeadline: video.hostDisconnectedDeadline,
    });
  }

  public onAlarm(): void {
    const video = this.read();
    if (!video) return;
    this.applyTransition(video, this.directory.clock());
  }

  public onHostRemoved(): void {
    const video = this.read();
    if (!video || video.status === "complete") return;
    const roomId = this.roomId();
    void this.storage.deletePrefix(videoPrefix(roomId, video.id));
    this.directory.repository.deleteRecord(VIDEO_RECORD_ID);
    this.directory.broadcastSnapshots();
  }

  public onRoomExpired(): void {
    const roomId = this.directory.repository.readRoomId();
    if (!roomId) return;
    void this.storage.deletePrefix(roomPrefix(roomId));
  }

  public onHostActivated(participant: RoomParticipant): void {
    if (participant.role !== "host") return;
    const video = this.read();
    if (!video?.hostDisconnectedDeadline) return;
    video.hostDisconnectedDeadline = null;
    this.write(video);
    this.directory.broadcast({
      version: PROTOCOL_VERSION,
      type: EVENTS.UPLOAD_HOST_DISCONNECTED,
      deadlineAt: null,
    });
  }

  public noteHostDisconnected(participant: RoomParticipant): void {
    if (participant.role !== "host") return;
    const video = this.read();
    if (!video || video.status === "complete") return;
    video.hostDisconnectedDeadline = participant.reconnectDeadline;
    this.write(video);
    this.directory.broadcast({
      version: PROTOCOL_VERSION,
      type: EVENTS.UPLOAD_HOST_DISCONNECTED,
      deadlineAt: participant.reconnectDeadline,
    });
    void this.directory.scheduleAlarm();
  }

  public async create(
    token: string,
    input: CreateVideoRequest,
    now: number,
  ): Promise<{
    videoId: string;
    files: SignedMediaFile[];
    livePlaylistUrl: string;
  }> {
    await this.requireHost(token, now);
    if (input.inputSizeBytes > this.directory.config.app.maxUploadBytes) {
      throw new CustomError(
        413,
        "FILE_TOO_LARGE",
        "This file is over the upload limit.",
      );
    }
    const declared = declaredFilesError(input.files);
    if (declared) {
      throw new CustomError(400, "INVALID_MEDIA", declared);
    }

    const roomId = this.roomId();
    const previous = this.read();
    if (previous) {
      await this.storage.deletePrefix(videoPrefix(roomId, previous.id));
      this.directory.repository.deleteRecord(VIDEO_RECORD_ID);
    }

    const videoId = crypto.randomUUID();
    const video: StoredVideo = {
      id: videoId,
      status: "uploading",
      originalName: input.originalName,
      inputSizeBytes: input.inputSizeBytes,
      fingerprint: input.fingerprint,
      selectedVideoStream: input.selectedVideoStream,
      selectedAudioStream: input.selectedAudioStream,
      selectedSubtitleStream: input.selectedSubtitleStream,
      files: input.files.map((file) => ({
        name: file.name,
        duration: file.duration,
        contentType: mediaContentType(file.name),
        uploaded: false,
      })),
      playback: idlePlayback(now),
      playbackStarted: false,
      bufferingParticipantIds: [],
      hostDisconnectedDeadline: null,
    };
    this.write(video);
    const files = await this.signFiles(roomId, video, video.files);
    this.directory.broadcastSnapshots();
    return {
      videoId,
      files,
      livePlaylistUrl: livePlaylistPath(roomId, videoId),
    };
  }

  public async progress(
    token: string,
    videoId: string,
    playlistText: string,
    now: number,
  ): Promise<void> {
    await this.requireHost(token, now);
    const video = this.requireVideo(videoId);
    const roomId = this.roomId();
    const checked = checkPlaylistText(playlistText, {
      complete: false,
      mediaPath: (name) => stableMediaPath(roomId, video.id, name),
    });
    if (!checked.ok) {
      throw new CustomError(400, "PLAYLIST_INVALID", checked.message);
    }
    await this.markPlaylistUploaded(roomId, video, checked.mediaNames);
    await this.storage.put(
      `${videoPrefix(roomId, video.id)}live.m3u8`,
      playlistText,
      PLAYLIST_TYPE,
    );
    this.applyTransition(video, now);
    this.write(video);
    this.broadcastProgress(video);
    await this.directory.scheduleAlarm();
  }

  public async complete(
    token: string,
    videoId: string,
    playlistText: string,
    now: number,
  ): Promise<void> {
    await this.requireHost(token, now);
    const video = this.requireVideo(videoId);
    const roomId = this.roomId();
    const checked = checkPlaylistText(playlistText, {
      complete: true,
      mediaPath: (name) => stableMediaPath(roomId, video.id, name),
    });
    if (!checked.ok) {
      throw new CustomError(400, "PLAYLIST_INVALID", checked.message);
    }
    await this.markPlaylistUploaded(roomId, video, checked.mediaNames);
    if (!allSegmentsUploaded(video.files)) {
      throw new CustomError(
        409,
        "UPLOAD_INCOMPLETE",
        "Upload the remaining segments before finishing.",
      );
    }
    const prefix = videoPrefix(roomId, video.id);
    await this.storage.put(
      `${prefix}playlist.m3u8`,
      playlistText,
      PLAYLIST_TYPE,
    );
    await this.storage.put(`${prefix}live.m3u8`, playlistText, PLAYLIST_TYPE);
    video.status = "complete";
    this.applyTransition(video, now);
    this.write(video);
    this.broadcastProgress(video);
    this.directory.broadcastSnapshots();
  }

  public async resume(
    token: string,
    videoId: string,
    fingerprint: string,
    now: number,
  ): Promise<{
    videoId: string;
    missing: SignedMediaFile[];
    livePlaylistUrl: string;
  }> {
    await this.requireHost(token, now);
    const video = this.requireVideo(videoId);
    if (video.fingerprint !== fingerprint) {
      throw new CustomError(
        409,
        "FINGERPRINT_MISMATCH",
        "Choose the same video file to continue this upload.",
      );
    }
    const roomId = this.roomId();
    const missing = video.files.filter((file) => !file.uploaded);
    return {
      videoId: video.id,
      missing: await this.signFiles(roomId, video, missing),
      livePlaylistUrl: livePlaylistPath(roomId, video.id),
    };
  }

  public async authorize(
    token: string,
    videoId: string,
    objectName: string,
    now: number,
  ): Promise<string> {
    await this.directory.authenticatedParticipant(token, now);
    const video = this.read();
    if (!video || video.id !== videoId) {
      throw new CustomError(
        404,
        "VIDEO_NOT_FOUND",
        "This video is unavailable.",
      );
    }
    const playlist =
      objectName === "live.m3u8" || objectName === "playlist.m3u8";
    const declared = video.files.some((file) => file.name === objectName);
    if (!playlist && !declared) {
      throw new CustomError(404, "MEDIA_NOT_FOUND", "Media object not found.");
    }
    if (objectName === "playlist.m3u8" && video.status !== "complete") {
      throw new CustomError(404, "MEDIA_NOT_FOUND", "Media object not found.");
    }
    return `${videoPrefix(this.roomId(), video.id)}${objectName}`;
  }

  public async play(participant: RoomParticipant, now: number): Promise<void> {
    const video = this.hostVideo(participant);
    if (video.playback.status === "waiting-for-upload") {
      throw new CustomError(
        409,
        "WAITING_FOR_UPLOAD",
        "Playback is waiting for the upload buffer.",
      );
    }
    video.playback = {
      status: "playing",
      positionSeconds: currentPosition(video.playback, now),
      updatedAt: now,
      version: video.playback.version + 1,
    };
    this.write(video);
    this.broadcastPlayback(video, EVENTS.PLAYBACK_CHANGED);
    await this.directory.scheduleAlarm();
  }

  public async pause(participant: RoomParticipant, now: number): Promise<void> {
    const video = this.hostVideo(participant);
    video.playback = {
      status: "paused",
      positionSeconds: currentPosition(video.playback, now),
      updatedAt: now,
      version: video.playback.version + 1,
    };
    this.write(video);
    this.broadcastPlayback(video, EVENTS.PLAYBACK_CHANGED);
  }

  public async seek(
    participant: RoomParticipant,
    positionSeconds: number,
    now: number,
  ): Promise<void> {
    const video = this.hostVideo(participant);
    if (positionSeconds > uploadedThroughSeconds(video.files)) {
      throw new CustomError(
        409,
        "SEEK_OUT_OF_RANGE",
        "Seek stays inside the uploaded range.",
      );
    }
    video.playback = {
      ...video.playback,
      status:
        video.playback.status === "waiting-for-upload"
          ? "waiting-for-upload"
          : video.playback.status === "idle"
            ? "paused"
            : video.playback.status,
      positionSeconds,
      updatedAt: now,
      version: video.playback.version + 1,
    };
    this.write(video);
    this.broadcastPlayback(video, EVENTS.PLAYBACK_CHANGED);
    await this.directory.scheduleAlarm();
  }

  public async buffering(
    participant: RoomParticipant,
    buffering: boolean,
  ): Promise<void> {
    const video = this.read();
    if (!video) return;
    const ids = new Set(video.bufferingParticipantIds);
    if (buffering) ids.add(participant.id);
    else ids.delete(participant.id);
    video.bufferingParticipantIds = [...ids];
    this.write(video);
    this.directory.broadcastSnapshots();
  }

  private hostVideo(participant: RoomParticipant): StoredVideo {
    if (participant.role !== "host") {
      throw new CustomError(
        403,
        "NOT_HOST",
        "Only the host can change the video.",
      );
    }
    const video = this.read();
    if (!video) {
      throw new CustomError(404, "VIDEO_NOT_FOUND", "This room has no video.");
    }
    return video;
  }

  private async requireHost(
    token: string,
    now: number,
  ): Promise<RoomParticipant> {
    const participant = await this.directory.authenticatedParticipant(
      token,
      now,
    );
    if (participant.role !== "host") {
      throw new CustomError(
        403,
        "NOT_HOST",
        "Only the host can change the video.",
      );
    }
    return participant;
  }

  private requireVideo(videoId: string): StoredVideo {
    const video = this.read();
    if (!video || video.id !== videoId) {
      throw new CustomError(
        404,
        "VIDEO_NOT_FOUND",
        "This video is unavailable.",
      );
    }
    return video;
  }

  private async markPlaylistUploaded(
    roomId: string,
    video: StoredVideo,
    mediaNames: string[],
  ): Promise<void> {
    for (const name of mediaNames) {
      const file = video.files.find((entry) => entry.name === name);
      if (!file) {
        throw new CustomError(
          400,
          "PLAYLIST_INVALID",
          "Playlist names an unknown object.",
        );
      }
      const present = await this.storage.head(
        objectKey(roomId, video.id, name),
      );
      if (!present) {
        throw new CustomError(
          409,
          "OBJECT_MISSING",
          `${name} is not in storage yet.`,
        );
      }
      file.uploaded = true;
    }
    const captions = video.files.find((file) => file.name === "captions.vtt");
    if (captions && !captions.uploaded) {
      captions.uploaded = await this.storage.head(
        objectKey(roomId, video.id, captions.name),
      );
    }
  }

  private applyTransition(video: StoredVideo, now: number): void {
    const transition = transitionPlayback({
      playback: video.playback,
      playbackStarted: video.playbackStarted,
      files: video.files,
      status: video.status,
      now,
      limits: {
        startBufferSeconds: this.directory.config.app.uploadStartBufferSeconds,
        lowWatermarkSeconds:
          this.directory.config.app.uploadLowWatermarkSeconds,
        resumeBufferSeconds:
          this.directory.config.app.uploadResumeBufferSeconds,
      },
    });
    video.playback = transition.playback;
    if (transition.kind === "start") video.playbackStarted = true;
    if (transition.kind === "start" || transition.kind === "resume") {
      this.broadcastPlayback(
        video,
        transition.kind === "start"
          ? EVENTS.PLAYBACK_CHANGED
          : EVENTS.PLAYBACK_RESUMED,
      );
    } else if (transition.kind === "wait") {
      this.broadcastPlayback(video, EVENTS.PLAYBACK_WAITING);
    }
  }

  private broadcastPlayback(
    video: StoredVideo,
    type:
      | typeof EVENTS.PLAYBACK_CHANGED
      | typeof EVENTS.PLAYBACK_WAITING
      | typeof EVENTS.PLAYBACK_RESUMED,
  ): void {
    const message = {
      version: PROTOCOL_VERSION,
      type,
      videoId: video.id,
      playback: video.playback,
      uploadedThroughSeconds: uploadedThroughSeconds(video.files),
    } satisfies ServerToClientMessage;
    this.directory.broadcast(message);
  }

  private broadcastProgress(video: StoredVideo): void {
    this.directory.broadcast({
      version: PROTOCOL_VERSION,
      type: EVENTS.UPLOAD_PROGRESS,
      videoId: video.id,
      status: video.status,
      uploadedThroughSeconds: uploadedThroughSeconds(video.files),
      uploadedSegments: segmentFiles(video.files).filter(
        (file) => file.uploaded,
      ).length,
      segmentCount: segmentFiles(video.files).length,
    });
  }

  private async signFiles(
    roomId: string,
    video: StoredVideo,
    files: StoredMediaFile[],
  ): Promise<SignedMediaFile[]> {
    const expires = this.directory.config.app.signedUploadUrlTtlSeconds;
    return Promise.all(
      files.map(async (file) => ({
        name: file.name,
        duration: file.duration,
        contentType: file.contentType,
        uploadUrl: await this.storage.signPut(
          objectKey(roomId, video.id, file.name),
          file.contentType,
          expires,
        ),
        playbackUrl: stableMediaPath(roomId, video.id, file.name),
      })),
    );
  }

  private read(): StoredVideo | null {
    const record = this.directory.repository
      .listRecords(VIDEO_RECORD_TYPE)
      .find((entry) => entry.recordId === VIDEO_RECORD_ID);
    if (!record) return null;
    const parsed = storedVideoSchema.safeParse(record.payload);
    return parsed.success ? parsed.data : null;
  }

  private write(video: StoredVideo): void {
    this.directory.repository.writeRecord({
      recordId: VIDEO_RECORD_ID,
      recordType: VIDEO_RECORD_TYPE,
      payload: video,
      createdAt: this.directory.clock(),
    });
  }

  private roomId(): string {
    const roomId = this.directory.repository.readRoomId();
    if (!roomId) {
      throw new CustomError(404, "ROOM_NOT_FOUND", "Room not found.");
    }
    return roomId;
  }
}

function idlePlayback(now: number): RoomPlayback {
  return {
    status: "idle",
    positionSeconds: 0,
    updatedAt: now,
    version: 0,
  };
}
