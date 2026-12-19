import type { RealtimeSfuService } from "../../services/realtime-sfu";
import type { Result } from "../../../src/shared/contracts/http";

/**
 * Translates provider failures without catching SQLite or notification errors.
 * A failed operation is idempotent and can be repeated from the journal.
 */
export class CleanupProviders {
  constructor(
    private readonly deletePrefix: (prefix: string) => Promise<void>,
    private readonly sfu: () => Pick<
      RealtimeSfuService,
      "findTrackMids" | "closeTracks"
    >,
  ) {}

  /**
   * Deletes a complete R2 prefix, including any writes since a prior sweep.
   */
  delete(prefix: string) {
    return this.attempt(() => this.deletePrefix(prefix));
  }

  /**
   * Preserves the distinction between a missing session and no matching tracks.
   */
  inspect(sessionId: string, trackId: string) {
    return this.attempt(() => this.sfu().findTrackMids(sessionId, trackId));
  }

  /**
   * Closes only mids belonging to the retired provider session.
   */
  close(sessionId: string, mids: string[]) {
    return this.attempt(() => this.sfu().closeTracks(sessionId, mids));
  }

  private async attempt<T>(
    operation: () => Promise<T>,
  ): Promise<Result<T, "RETRY">> {
    try {
      return [await operation(), null];
    } catch (error: unknown) {
      if (!(error instanceof Error))
        console.error("Unexpected cleanup provider failure.");
      return [null, "RETRY"];
    }
  }
}
