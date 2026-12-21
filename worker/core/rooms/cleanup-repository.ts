import { z } from "zod";
import {
  timestampSchema,
  uuidSchema,
} from "../../../src/shared/contracts/domain";

const cleanupTaskSchema = z.object({
  id: uuidSchema,
  videoId: uuidSchema.nullable(),
  type: z.enum(["R2_PREFIX", "SFU_SESSION"]),
  identifier: z.string(),
  attempts: z.number().int().nonnegative(),
  nextRetryAt: timestampSchema,
});

const voiceCleanupSchema = z.object({
  sessionId: z.string().min(1),
  mids: z.array(z.string().min(1)),
  pendingTrackId: uuidSchema.optional(),
});
export type VoiceCleanup = z.infer<typeof voiceCleanupSchema>;
export type CleanupTask = z.infer<typeof cleanupTaskSchema>;

/**
 * Decode one locator inside its own retry boundary. A malformed record
 * must not prevent unrelated cleanup work from running.
 */
export function voiceLocator(identifier: string): VoiceCleanup {
  return voiceCleanupSchema.parse(JSON.parse(identifier));
}

/**
 * Journals cleanup work on the room connection. Callers own transaction scope
 * when a state transition also inserts or completes a task.
 */
export class CleanupRepository {
  constructor(
    private readonly sql: SqlStorage,
    private readonly randomId: () => string,
  ) {}

  /**
   * Revokes further room operations before external cleanup starts.
   */
  markTerminating(roomId: string): void {
    this.sql.exec("UPDATE rooms SET status='TERMINATING' WHERE id=?", roomId);
  }

  /**
   * Queues either a video prefix for discard or a full room prefix.
   */
  queuePrefix(prefix: string, now: number, videoId?: string): void {
    const id = this.insert("R2_PREFIX", prefix, now);
    if (videoId)
      this.sql.exec(
        "UPDATE cleanup_tasks SET video_id=? WHERE id=?",
        videoId,
        id,
      );
  }

  /**
   * Persists the retired session's known and unresolved track locators.
   */
  queueVoice(task: VoiceCleanup, now: number): void {
    if (task.mids.length === 0 && !task.pendingTrackId) return;
    this.insert("SFU_SESSION", JSON.stringify(task), now);
  }

  private insert(
    type: CleanupTask["type"],
    identifier: string,
    now: number,
  ): string {
    const id = this.randomId();
    this.sql.exec(
      "INSERT INTO cleanup_tasks(id,resource_type,resource_identifier,next_retry_at,created_at) VALUES(?,?,?,?,?)",
      id,
      type,
      identifier,
      now,
      now,
    );
    return id;
  }

  /**
   * Reads the earliest retry across active and terminal cleanup.
   */
  nextDeadline(): number | null {
    return this.sql
      .exec<{ deadline: number | null }>(
        "SELECT MIN(next_retry_at) AS deadline FROM cleanup_tasks",
      )
      .one().deadline;
  }

  /**
   * Reads due work in stable order. Invalid stored locators stay durable
   * and cannot be mistaken for successful provider closure.
   */
  due(now: number): CleanupTask[] {
    return this.sql
      .exec(
        `SELECT id,video_id AS videoId,resource_type AS type,resource_identifier AS identifier,
      attempt_count AS attempts,next_retry_at AS nextRetryAt
      FROM cleanup_tasks WHERE next_retry_at<=? ORDER BY next_retry_at,id`,
        now,
      )
      .toArray()
      .map((row) => cleanupTaskSchema.parse(row));
  }

  /**
   * Matches a late provider result to the exact retired session and track.
   * Unrelated or malformed journal entries stay under normal alarm recovery.
   */
  retiredAllocation(sessionId: string, trackId: string) {
    const row = this.sql
      .exec<{ id: string; identifier: string }>(
        `SELECT id,resource_identifier AS identifier FROM cleanup_tasks
       WHERE resource_type='SFU_SESSION' AND json_valid(resource_identifier)
         AND json_extract(resource_identifier,'$.sessionId')=?
         AND json_extract(resource_identifier,'$.pendingTrackId')=?`,
        sessionId,
        trackId,
      )
      .toArray()[0];
    return row ? { id: row.id, voice: voiceLocator(row.identifier) } : null;
  }

  /**
   * Records discovered mids before force-close can make them invisible.
   */
  saveVoice(id: string, voice: VoiceCleanup): void {
    this.sql.exec(
      "UPDATE cleanup_tasks SET resource_identifier=? WHERE id=?",
      JSON.stringify(voice),
      id,
    );
  }

  /**
   * Room-wide cleanup waits for all grants. Per-video work must never
   * inherit a replacement upload's later expiry.
   */
  sweep(videoId: string | null): number | null {
    return this.sql
      .exec<{ deadline: number | null }>(
        "SELECT MAX(sweep_at) AS deadline FROM uploads WHERE ? IS NULL OR video_id=?",
        videoId,
        videoId,
      )
      .one().deadline;
  }

  /**
   * Schedules a delayed sweep without counting it as a failed attempt.
   */
  scheduleSweep(id: string, deadline: number): void {
    this.sql.exec(
      "UPDATE cleanup_tasks SET next_retry_at=? WHERE id=?",
      deadline,
      id,
    );
  }

  /**
   * Advances the durable backoff after a failed attempt.
   */
  retry(id: string, deadline: number): void {
    this.sql.exec(
      "UPDATE cleanup_tasks SET attempt_count=attempt_count+1,next_retry_at=? WHERE id=?",
      deadline,
      id,
    );
  }

  /**
   * Removes the discarded aggregate in the task completion transaction.
   */
  removeVideo(videoId: string): void {
    if (
      !this.sql
        .exec(
          "SELECT id FROM videos WHERE id=? AND status='DISCARDING'",
          videoId,
        )
        .toArray().length
    )
      throw new Error("Invalid video cleanup target.");
    this.sql.exec("DELETE FROM uploads WHERE video_id=?", videoId);
    this.sql.exec("DELETE FROM videos WHERE id=?", videoId);
  }

  /**
   * Removes a task after its external and local work has succeeded.
   */
  complete(id: string): void {
    this.sql.exec("DELETE FROM cleanup_tasks WHERE id=?", id);
  }
}
