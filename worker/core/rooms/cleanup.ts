import { z } from "zod";
import {
  timestampSchema,
  uuidSchema,
} from "../../../src/shared/contracts/domain";
import { roomPrefix } from "../../../src/shared/media/names";

const cleanupTaskSchema = z.object({
  id: uuidSchema,
  type: z.enum(["R2_PREFIX", "SFU_SESSION"]),
  identifier: z.string(),
  attempts: z.number().int().nonnegative(),
  nextRetryAt: timestampSchema,
});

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
   * Processes due work outside SQLite transactions. Failed and unsupported
   * tasks remain durable. The single room alarm wakes at the next retry.
   */
  async run(): Promise<void> {
    const tasks = this.storage.sql
      .exec(
        `SELECT id, resource_type AS type, resource_identifier AS identifier, attempt_count AS attempts,
       next_retry_at AS nextRetryAt FROM cleanup_tasks ORDER BY next_retry_at, id`,
      )
      .toArray()
      .map((row) => cleanupTaskSchema.parse(row));

    for (const task of tasks) {
      if (task.nextRetryAt > this.clock()) continue;
      if (task.type !== "R2_PREFIX") {
        this.defer(task);
        continue;
      }
      try {
        await this.deletePrefix(task.identifier);
      } catch {
        // Deletion is idempotent. Every failed external operation keeps its
        // task and retry deadline, including unexpected provider rejections.
        this.defer(task);
        continue;
      }
      this.storage.sql.exec("DELETE FROM cleanup_tasks WHERE id = ?", task.id);
    }

    const next = this.storage.sql
      .exec<{ deadline: number | null }>(
        "SELECT MIN(next_retry_at) AS deadline FROM cleanup_tasks",
      )
      .one().deadline;
    if (next === null) await this.storage.deleteAll();
    else await this.storage.setAlarm(next);
  }

  private defer(task: z.infer<typeof cleanupTaskSchema>): void {
    this.storage.sql.exec(
      "UPDATE cleanup_tasks SET attempt_count = attempt_count + 1, next_retry_at = ? WHERE id = ?",
      cleanupRetryAt(this.clock(), task.attempts),
      task.id,
    );
  }
}
