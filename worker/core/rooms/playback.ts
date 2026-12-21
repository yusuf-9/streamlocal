import type {
  ParticipantPlayback,
  Room,
  RoomPlayback,
} from "../../../src/shared/contracts/domain";
import type { PlaybackCommand } from "../../../src/shared/contracts/realtime";
import type { RoomRepository } from "./repository";
import type { RoomUpload } from "./upload";

/**
 * Only host intent is durable. Actual local positions are rebuilt from reports
 * after hibernation and cannot cause an unsolicited change on another player.
 */
export class Playback {
  private readonly positions = new Map<string, ParticipantPlayback>();
  constructor(
    private readonly repository: RoomRepository,
    private readonly upload: RoomUpload,
  ) {}

  /**
   * Projects current reports without exposing the mutable registry.
   */
  reports(): ParticipantPlayback[] {
    return [...this.positions.values()];
  }

  /**
   * Drops last-known positions only after permanent departures commit.
   */
  removeReports(participantIds: readonly string[]): void {
    for (const id of participantIds) this.positions.delete(id);
  }

  /**
   * Clears all reports after a committed video discard.
   */
  resetReports(): void {
    this.positions.clear();
  }

  /**
   * Apply an authorized command against the published prefix. Seeking back
   * from the end prepares a paused replay.
   */
  command(command: PlaybackCommand, now: number): RoomPlayback | null {
    const state = this.upload.snapshot();
    const { positionSeconds } = command.payload;
    if (
      !state ||
      state.video.id !== command.payload.videoId ||
      state.playback.status === "IDLE" ||
      positionSeconds > state.video.availableDurationSeconds
    )
      return null;
    let status = state.playback.status;
    switch (command.type) {
      case "playback.end":
        if (
          state.upload.status !== "COMPLETED" ||
          positionSeconds !== state.video.availableDurationSeconds
        )
          return null;
        status = "ENDED";
        break;
      case "playback.play":
        status = "PLAYING";
        break;
      case "playback.pause":
        status = "PAUSED";
        break;
      case "playback.seek":
        if (status === "ENDED") status = "PAUSED";
    }
    const anchor = { status, positionSeconds, updatedAt: now };
    this.repository.savePlayback(anchor);
    return anchor;
  }

  /**
   * A report refreshes the host anchor without overwriting host intent when
   * local autoplay is blocked or the player is waiting for more data.
   */
  report(
    room: Room,
    participantId: string,
    payload: Pick<ParticipantPlayback, "status" | "positionSeconds"> & {
      videoId: string;
    },
    now: number,
  ) {
    const state = this.upload.snapshot();
    if (
      !state ||
      state.playback.status === "IDLE" ||
      state.video.id !== payload.videoId ||
      payload.status === "IDLE" ||
      payload.positionSeconds > state.video.availableDurationSeconds ||
      (payload.status === "ENDED" && state.upload.status !== "COMPLETED")
    )
      return null;
    const report = {
      status: payload.status,
      positionSeconds: payload.positionSeconds,
      participantId,
      timestamp: now,
    };
    if (
      participantId === room.hostParticipantId &&
      state.playback.status === "PLAYING"
    ) {
      this.repository.savePlayback({
        status: "PLAYING",
        positionSeconds: payload.positionSeconds,
        updatedAt: now,
      });
    }
    this.positions.set(participantId, report);
    return { ...report, videoId: payload.videoId };
  }

  /**
   * Keep the durable anchor when a successor has yet to report. Buffering
   * represents a request to play once data arrives.
   */
  adopt(id: string, now: number) {
    const report = this.positions.get(id);
    const state = this.upload.snapshot();
    if (!report || !state || state.playback.status === "IDLE") return;
    const elapsed =
      report.status === "PLAYING"
        ? Math.max(0, now - report.timestamp) / 1000
        : 0;
    this.repository.savePlayback({
      status: report.status === "BUFFERING" ? "PLAYING" : report.status,
      positionSeconds: Math.min(
        state.video.availableDurationSeconds,
        report.positionSeconds + elapsed,
      ),
      updatedAt: now,
    });
  }
}
