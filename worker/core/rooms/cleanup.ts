import { z } from "zod";
import {
  timestampSchema,
  uuidSchema,
} from "../../../src/shared/contracts/domain";
import { roomPrefix } from "../../../src/shared/media/names";
import type { RealtimeSfuService } from "../../services/realtime-sfu";

const cleanupTaskSchema = z.object({
  id: uuidSchema,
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
type VoiceCleanup = z.infer<typeof voiceCleanupSchema>;

const INITIAL_RETRY_MS = 5_000;
const MAXIMUM_RETRY_MS = 300_000;

/**
 * Computes the next durable retry from the previous failure count. Backoff
 * starts at five seconds and caps at five minutes even after repeated failure.
 */
export function cleanupRetryAt(now: number, attempts: number): number {
  return now + Math.min(MAXIMUM_RETRY_MS, INITIAL_RETRY_MS * 2 ** attempts);
}

/**
 * Persists termination and its cleanup work before releasing room resources.
 * External deletion is idempotent and SQLite is purged only after all tasks
 * have succeeded. A restarted object can retry without in-memory state.
 */
export class RoomCleanup {
  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly clock: () => number,
    private readonly randomId: () => string,
    private readonly deletePrefix: (prefix: string) => Promise<void>,
    private readonly sfu: () => Pick<
      RealtimeSfuService,
      "findTrackMids" | "closeTracks"
    >,
    private readonly retireVoice: (now: number) => void,
    private readonly hasVoiceOperations: () => boolean,
    private readonly discarded: (id: string) => void = () => undefined,
  ) {}

  /**
   * Revokes room access and queues deletion of the full room prefix as one
   * transaction. This covers orphaned media even when there is no video row.
   */
  begin(roomId: string, now: number): void {
    this.storage.transactionSync(() => {
      this.storage.sql.exec(
        "UPDATE rooms SET status = 'TERMINATING' WHERE id = ?",
        roomId,
      );
      this.retireVoice(now);
      this.storage.sql.exec(
        `INSERT INTO cleanup_tasks (id, resource_type, resource_identifier, next_retry_at, created_at)
         VALUES (?, 'R2_PREFIX', ?, ?, ?)`,
        this.randomId(),
        roomPrefix(roomId),
        now,
        now,
      );
    });
  }

  /**
   * Journals the exact provider locators before requesting external closure.
   * A single locator belongs to the retired session, never its replacement.
   */
  queueVoice(task: VoiceCleanup, now: number): void {
    if (task.mids.length === 0 && !task.pendingTrackId) return;
    this.storage.sql.exec(
      `INSERT INTO cleanup_tasks (id, resource_type, resource_identifier, next_retry_at, created_at)
       VALUES (?, 'SFU_SESSION', ?, ?, ?)`,
      this.randomId(),
      JSON.stringify(task),
      now,
      now,
    );
  }

  nextDeadline(): number | null {
    const deadline = this.storage.sql
      .exec<{ deadline: number | null }>(
        "SELECT MIN(next_retry_at) AS deadline FROM cleanup_tasks",
      )
      .one().deadline;
    return deadline === null || !this.hasVoiceOperations()
      ? deadline
      : Math.max(deadline, this.clock() + 1_000);
  }

  /**
   * Processes due work outside SQLite transactions. Failed and unsupported
   * tasks remain durable. The single room alarm wakes at the next retry.
   */
  async run(terminating: boolean): Promise<void> {
    // A retiring session may still be receiving a provider response with
    // newly allocated mids. Wait to close and purge until it has settled.
    if (this.hasVoiceOperations()) {
      if (terminating) await this.storage.setAlarm(this.clock() + 1_000);
      return;
    }

    const tasks = this.storage.sql
      .exec(
        `SELECT id, resource_type AS type, resource_identifier AS identifier, attempt_count AS attempts,
       next_retry_at AS nextRetryAt FROM cleanup_tasks ORDER BY next_retry_at, id`,
      )
      .toArray()
      .map((row) => cleanupTaskSchema.parse(row));

    for (const task of tasks) {
      if (task.nextRetryAt > this.clock()) continue;
      let complete = false;
      try {
        if (task.type === "R2_PREFIX") {
          await this.deletePrefix(task.identifier);
          const sql = this.storage.sql;
          const upload = sql
            .exec<{ id: string; sweep: number | null; status: string }>(
              "SELECT video_id AS id,sweep_at AS sweep,status FROM uploads",
            )
            .toArray()[0];
          if (upload?.sweep && upload.sweep > this.clock()) {
            sql.exec(
              "UPDATE cleanup_tasks SET next_retry_at=? WHERE id=?",
              upload.sweep,
              task.id,
            );
            continue;
          }
          if (
            upload?.status === "DISCARDING" &&
            task.identifier.endsWith("/videos/" + upload.id + "/")
          ) {
            this.storage.transactionSync(() => {
              sql.exec("DELETE FROM uploads");
              sql.exec("DELETE FROM videos");
              sql.exec("DELETE FROM cleanup_tasks WHERE id=?", task.id);
            });
            if (!terminating) this.discarded(upload.id);
            continue;
          }
          complete = true;
        } else {
          complete = await this.closeVoice(task.id, task.identifier);
        }
      } catch {
        // Preserve every failed external operation, including unexpected
        // provider rejections, for idempotent retry.
        complete = false;
      }
      if (complete)
        this.storage.sql.exec(
          "DELETE FROM cleanup_tasks WHERE id = ?",
          task.id,
        );
      else this.defer(task);
    }

    if (!terminating) return;
    const next = this.nextDeadline();
    if (next === null) await this.storage.deleteAll();
    else await this.storage.setAlarm(next);
  }

  private async closeVoice(id: string, identifier: string): Promise<boolean> {
    const task = voiceCleanupSchema.parse(JSON.parse(identifier));
    const sfu = this.sfu();
    if (task.pendingTrackId) {
      const discoveredMids = await sfu.findTrackMids(
        task.sessionId,
        task.pendingTrackId,
      );
      if (discoveredMids === null) return true;
      if (discoveredMids.length > 0) {
        // Persist the receiving mids before issuing the force-close. The SFU
        // may remove them from inspection even when the close response is lost.
        task.mids = [...new Set([...task.mids, ...discoveredMids])];
        delete task.pendingTrackId;
        this.storage.sql.exec(
          "UPDATE cleanup_tasks SET resource_identifier = ? WHERE id = ?",
          JSON.stringify(task),
          id,
        );
      }
    }
    if (task.mids.length > 0) await sfu.closeTracks(task.sessionId, task.mids);
    // An empty inspection can precede the allocation we are looking for.
    return !task.pendingTrackId;
  }

  private defer(task: z.infer<typeof cleanupTaskSchema>): void {
    this.storage.sql.exec(
      "UPDATE cleanup_tasks SET attempt_count = attempt_count + 1, next_retry_at = ? WHERE id = ?",
      cleanupRetryAt(this.clock(), task.attempts),
      task.id,
    );
  }
}
