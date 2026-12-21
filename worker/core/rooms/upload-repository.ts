import {
  videoSchema,
  uploadSchema,
} from "../../../src/shared/contracts/domain";
import type {
  UploadStart,
  UploadState,
} from "../../../src/shared/contracts/upload";
import type { RoomRepository } from "./repository";

/**
 * Stores the aggregate video and upload rows. Manifests and credentials
 * remain transient and never enter the durable projection.
 */
export class UploadRepository {
  constructor(
    private readonly sql: SqlStorage,
    private readonly repository: RoomRepository,
  ) {}

  /**
   * Projects only aggregate, public upload data for the room snapshot.
   */
  snapshot(): UploadState | null {
    const row = this.sql
      .exec(
        `SELECT id,filename,file_size_bytes AS fileSizeBytes,duration_seconds AS durationSeconds,width,height,frame_rate AS frameRate,video_codec AS videoCodec,audio_codec AS audioCodec,has_subtitles AS hasSubtitles,availability,available_duration_seconds AS availableDurationSeconds,created_at AS createdAt FROM videos WHERE status='ACTIVE'`,
      )
      .toArray()[0];
    if (!row) return null;
    const video = videoSchema.parse({
      ...row,
      hasSubtitles: Boolean(row.hasSubtitles),
    });
    const upload = uploadSchema.parse(
      this.sql
        .exec(
          `SELECT id,video_id AS videoId,participant_id AS participantId,status,total_segments AS totalSegments,uploaded_segments AS uploadedSegments,created_at AS createdAt,updated_at AS updatedAt,completed_at AS completedAt FROM uploads WHERE video_id=?`,
          video.id,
        )
        .one(),
    );
    return { video, upload, playback: this.repository.playback() };
  }

  /**
   * Matches retries of the original start request.
   */
  hasStart(videoId: string, startId: string): boolean {
    return (
      this.sql
        .exec(
          "SELECT id FROM uploads WHERE start_id=? AND video_id=?",
          startId,
          videoId,
        )
        .toArray().length !== 0
    );
  }

  /**
   * A delayed retry must not resurrect a start after physical cleanup.
   */
  retired(startId: string) {
    return (
      this.sql
        .exec("SELECT 1 FROM retired_upload_starts WHERE start_id=?", startId)
        .toArray().length > 0
    );
  }

  /**
   * Inserts both halves of a new upload in the caller's transaction.
   */
  insert(
    roomId: string,
    participant: string,
    videoId: string,
    uploadId: string,
    source: UploadStart,
    now: number,
  ): void {
    this.sql.exec(
      `INSERT INTO videos(id,room_id,filename,file_size_bytes,duration_seconds,width,height,frame_rate,video_codec,audio_codec,has_subtitles,availability,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,'UNAVAILABLE',?)`,
      videoId,
      roomId,
      source.filename,
      source.fileSizeBytes,
      source.durationSeconds,
      source.width,
      source.height,
      source.frameRate,
      source.videoCodec,
      source.audioCodec,
      Number(source.hasSubtitles),
      now,
    );
    this.sql.exec(
      `INSERT INTO uploads(id,video_id,participant_id,status,created_at,updated_at,start_id) VALUES(?,?,?,'PROCESSING',?,?,?)`,
      uploadId,
      videoId,
      participant,
      now,
      now,
      source.startId,
    );
    this.sql.exec(
      "UPDATE room_playback SET video_id=? WHERE room_id=?",
      videoId,
      roomId,
    );
  }

  /**
   * Leaves finished and already interrupted uploads untouched.
   */
  interrupt(id: string, now: number): boolean {
    const changed = this.sql.exec(
      "UPDATE uploads SET status='INTERRUPTED', updated_at=? WHERE participant_id=? AND video_id IN (SELECT id FROM videos WHERE status='ACTIVE') AND status IN ('PROCESSING','UPLOADING')",
      now,
      id,
    ).rowsWritten;

    return changed > 0;
  }

  /**
   * Reserves the longest delayed sweep across grant renewals.
   */
  reserveWindow(
    videoId: string,
    count: number,
    now: number,
    sweepAt: number,
  ): void {
    this.sql.exec(
      "UPDATE uploads SET status='UPLOADING',total_segments=?,updated_at=?,sweep_at=MAX(COALESCE(sweep_at,0),?) WHERE video_id=?",
      count,
      now,
      sweepAt,
      videoId,
    );
  }

  /**
   * Saves the published prefix and corresponding media duration together.
   */
  progress(
    videoId: string,
    status: "PROCESSING" | "INTERRUPTED" | "UPLOADING",
    count: number,
    duration: number,
    now: number,
  ): void {
    this.sql.exec(
      "UPDATE uploads SET status=?,uploaded_segments=?,updated_at=? WHERE video_id=?",
      status,
      count,
      now,
      videoId,
    );
    this.sql.exec(
      "UPDATE videos SET available_duration_seconds=? WHERE id=?",
      duration,
      videoId,
    );
  }

  /**
   * Records the first accepted completion time.
   */
  complete(videoId: string, now: number): void {
    this.sql.exec(
      "UPDATE uploads SET status='COMPLETED',completed_at=?,updated_at=? WHERE video_id=?",
      now,
      now,
      videoId,
    );
  }

  /**
   * Makes a prefix or the complete video available for playback.
   */
  setAvailability(
    videoId: string,
    availability: UploadState["video"]["availability"],
  ): void {
    this.sql.exec(
      "UPDATE videos SET availability=? WHERE id=?",
      availability,
      videoId,
    );
  }

  /**
   * Fences grants in the discard transaction.
   */
  discard(videoId: string, now: number): void {
    this.sql.exec(
      "INSERT INTO retired_upload_starts SELECT start_id FROM uploads WHERE video_id=? AND start_id IS NOT NULL",
      videoId,
    );
    this.sql.exec(
      "UPDATE videos SET status='DISCARDING',discarded_at=? WHERE id=? AND status='ACTIVE'",
      now,
      videoId,
    );
    this.sql.exec(
      "UPDATE room_playback SET video_id=NULL WHERE video_id=?",
      videoId,
    );
    this.sql.exec(
      "UPDATE uploads SET status='DISCARDING',updated_at=? WHERE video_id=?",
      now,
      videoId,
    );
  }
}
