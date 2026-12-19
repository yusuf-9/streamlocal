import { roomPrefix } from "../../../src/shared/media/names";
import {
  voiceLocator,
  type CleanupRepository,
  type CleanupTask,
  type VoiceCleanup,
} from "./cleanup-repository";
import type { CleanupProviders } from "./cleanup-providers";
import type { RoomRepository } from "./repository";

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
 * Runs durable cleanup one task at a time. The lifecycle coordinator owns
 * alarms and final purge. Discard completion is published only after commit.
 */
export class RoomCleanup {
  constructor(
    private readonly rooms: RoomRepository,
    private readonly tasks: CleanupRepository,
    private readonly providers: CleanupProviders,
    private readonly clock: () => number,
    private readonly retireVoice: (now: number) => void,
    private readonly hasVoiceOperations: () => boolean,
    private readonly discarded: (id: string) => void,
  ) {}

  /**
   * Journals every retired session and the room prefix with revocation.
   */
  begin(roomId: string, now: number): void {
    this.rooms.transact(() => {
      this.tasks.markTerminating(roomId);
      this.retireVoice(now);
      this.tasks.queuePrefix(roomPrefix(roomId), now);
    });
  }

  /**
   * Pending allocations can add mids to the retired session. Wait for them
   * before cleanup or terminal purge, even when no tasks remain.
   */
  nextDeadline(terminating = false): number | null {
    const next = this.tasks.nextDeadline();
    if (!this.hasVoiceOperations()) return next;
    if (terminating) return this.clock() + 1000;
    return next === null ? null : Math.max(next, this.clock() + 1000);
  }

  /**
   * Provider failures retain the original task. A failed journal mutation
   * also requires replay, even if external deletion already succeeded.
   */
  async run(): Promise<void> {
    if (this.hasVoiceOperations()) return;
    for (const task of this.tasks.due(this.clock())) {
      let result: "retry" | "done" | { discarded: string };
      try {
        result =
          task.type === "R2_PREFIX"
            ? await this.deletePrefix(task.id, task.identifier)
            : await this.closeVoice(task.id, voiceLocator(task.identifier));
      } catch (error: unknown) {
        // Provider failures are typed results. Journal errors leave a durable
        // task because all multi-row completion writes commit atomically.
        if (!(error instanceof Error))
          console.error("Unexpected cleanup journal failure.");
        this.retry(task);
        continue;
      }
      if (result === "retry") this.retry(task);
      else if (result !== "done" && this.rooms.findRoom()?.status === "ACTIVE")
        this.discarded(result.discarded);
    }
  }

  private retry(task: CleanupTask): void {
    this.tasks.retry(task.id, cleanupRetryAt(this.clock(), task.attempts));
  }

  private async deletePrefix(
    id: string,
    prefix: string,
  ): Promise<"retry" | "done" | { discarded: string }> {
    const [, failure] = await this.providers.delete(prefix);
    if (failure) return "retry";
    const upload = this.tasks.upload();
    if (upload?.sweep && upload.sweep > this.clock()) {
      this.tasks.scheduleSweep(id, upload.sweep);
      return "done";
    }
    if (
      upload?.status === "DISCARDING" &&
      prefix.endsWith("/videos/" + upload.id + "/")
    ) {
      this.rooms.transact(() => {
        this.tasks.removeVideo(upload.id);
        this.tasks.complete(id);
      });
      return { discarded: upload.id };
    }
    this.tasks.complete(id);
    return "done";
  }

  private async closeVoice(
    id: string,
    voice: VoiceCleanup,
  ): Promise<"retry" | "done"> {
    let target = voice;
    if (voice.pendingTrackId) {
      const [mids, failure] = await this.providers.inspect(
        voice.sessionId,
        voice.pendingTrackId,
      );
      if (failure) return "retry";
      if (mids === null) {
        this.tasks.complete(id);
        return "done";
      }
      if (mids.length > 0) {
        target = {
          sessionId: voice.sessionId,
          mids: [...new Set([...voice.mids, ...mids])],
        };
        this.tasks.saveVoice(id, target);
      }
    }
    if (target.mids.length > 0) {
      const [, failure] = await this.providers.close(
        target.sessionId,
        target.mids,
      );
      if (failure) return "retry";
    }
    // Empty inspection can precede the allocation. Known mids alone are
    // insufficient evidence that the pending track has been closed.
    if (target.pendingTrackId) return "retry";
    this.tasks.complete(id);
    return "done";
  }
}
