import { ServiceFailure } from "../server/errors";
import type { CleanupRepository } from "./cleanup-repository";
import type { Room } from "../../../src/shared/contracts/domain";
import type {
  Manifest,
  UploadCommand,
  UploadState,
  UploadReply,
} from "../../../src/shared/contracts/upload";
import type { ServerMessage } from "../../../src/shared/contracts/realtime";
import { videoPrefix } from "../../../src/shared/media/names";
import type Config from "../config";
import type { RoomRepository } from "./repository";
import type { UploadRepository } from "./upload-repository";

/**
 * Describes a transient signing window after its durable sweep is committed.
 */
export interface SigningPlan {
  roomId: string;
  manifest: Manifest;
  now: number;
  ttl: number;
}

type Outcome =
  | "FORBIDDEN"
  | "INVALID_INPUT"
  | {
      events: ServerMessage[];
      reply: Exclude<UploadReply, { type: "upload.authorized" }>;
    }
  | { events: ServerMessage[]; plan: SigningPlan };

/**
 * Owns the single room video. Commands commit aggregate state and cleanup
 * deadlines before any grant can leave the object. Manifest data is transient.
 */
export class RoomUpload {
  constructor(
    private readonly uploads: UploadRepository,
    private readonly repository: RoomRepository,
    private readonly cleanup: Pick<CleanupRepository, "queuePrefix">,
    private readonly settings: Pick<
      Config["app"],
      "maxUploadBytes" | "signedUploadUrlTtlSeconds" | "initialBufferSeconds"
    >,
    private readonly randomId: () => string,
    private readonly requireSigner: () => void,
  ) {}

  /**
   * Projects only aggregate, public upload data for the room snapshot.
   */
  snapshot(): UploadState | null {
    return this.uploads.snapshot();
  }

  private current(): UploadState {
    const state = this.snapshot();
    if (!state) throw new Error("Missing upload");
    return state;
  }

  /**
   * Retains published media on disconnection and permanent departure.
   */
  interrupt(id: string, now: number): ServerMessage[] {
    const changed = this.uploads.interrupt(id, now);
    return changed
      ? [{ type: "upload.interrupted", payload: this.current() }]
      : [];
  }

  /**
   * Rechecks the current host before applying an authenticated command.
   */
  handle(
    room: Room,
    participant: string,
    command: UploadCommand,
    now: number,
  ): Outcome {
    if (room.hostParticipantId !== participant) return "FORBIDDEN";
    return this.repository.transact(() =>
      this.apply(room, participant, command, now),
    );
  }

  private apply(
    room: Room,
    participant: string,
    command: UploadCommand,
    now: number,
  ): Outcome {
    const state = this.snapshot();

    if (command.type === "upload.start")
      return this.start(room, participant, command, now, state);
    if (!state || state.video.id !== command.payload.videoId)
      return "FORBIDDEN";
    const { upload } = state;
    if (command.type === "upload.discard")
      return this.discard(room, command, now, state);
    if (upload.participantId !== participant || upload.status === "DISCARDING")
      return "FORBIDDEN";
    if (upload.status === "COMPLETED") {
      if (command.type !== "upload.complete") return "FORBIDDEN";
      return {
        events: [],
        reply: {
          type: "upload.completed",
          requestId: command.requestId,
          payload: state,
        },
      };
    }
    if (command.type === "upload.authorize")
      return this.authorize(room, command, now, state);
    return this.publish(command, now, state);
  }

  private start(
    room: Room,
    participant: string,
    command: Extract<UploadCommand, { type: "upload.start" }>,
    now: number,
    state: UploadState | null,
  ): Outcome {
    const { requestId } = command;
    const events: ServerMessage[] = [];
    const source = command.payload;
    if (source.fileSizeBytes > this.settings.maxUploadBytes)
      return "INVALID_INPUT";
    if (state) {
      if (
        state.upload.participantId !== participant ||
        state.upload.status === "DISCARDING" ||
        !this.uploads.hasStart(source.startId)
      )
        return "FORBIDDEN";
    } else {
      this.uploads.insert(
        room.id,
        participant,
        this.randomId(),
        this.randomId(),
        source,
        now,
      );
      events.push({ type: "video.created", payload: this.current() });
    }
    return {
      events,
      reply: { type: "upload.started", requestId, payload: this.current() },
    };
  }

  private discard(
    room: Room,
    command: Extract<UploadCommand, { type: "upload.discard" }>,
    now: number,
    state: UploadState,
  ): Outcome {
    const { video, upload } = state;
    const { requestId } = command;
    const events: ServerMessage[] = [];
    if (upload.status === "COMPLETED") return "FORBIDDEN";
    if (upload.status !== "DISCARDING") {
      this.uploads.discard(now);
      this.cleanup.queuePrefix(videoPrefix(room.id, video.id), now);
      this.repository.savePlayback({
        status: "IDLE",
        positionSeconds: 0,
        updatedAt: now,
      });
      events.push(
        { type: "playback.reset", payload: this.repository.playback() },
        { type: "upload.updated", payload: this.current() },
      );
    }
    return {
      events,
      reply: {
        type: "upload.discard.accepted",
        requestId,
        payload: this.current(),
      },
    };
  }

  /**
   * Persist the expiry fence before handing a signing plan to the caller.
   */
  private authorize(
    room: Room,
    command: Extract<UploadCommand, { type: "upload.authorize" }>,
    now: number,
    state: UploadState,
  ): Outcome {
    const { video, upload } = state;
    const settings = this.settings;
    const events: ServerMessage[] = [];
    const manifest = command.payload;
    const count = manifest.segments.length;
    if (
      (upload.totalSegments !== null && count !== upload.totalSegments) ||
      video.hasSubtitles !== Boolean(manifest.subtitle)
    )
      return "INVALID_INPUT";
    const ttl = Math.min(
      settings.signedUploadUrlTtlSeconds,
      Math.floor((room.expiresAt - now) / 1000),
    );
    if (ttl < 1) return "FORBIDDEN";
    // A second pass catches writes that land after the immediate deletion.
    // This grace is a mitigation, not a provider guarantee (OQ-02).
    const sweepAt = now + ttl * 1000 + 300000;
    // Validate configuration before committing a status change. Signing itself
    // runs only after the delayed sweep is durable.
    try {
      this.requireSigner();
    } catch (cause: unknown) {
      throw new ServiceFailure("uploadSigning", cause);
    }
    this.uploads.reserveWindow(count, now, sweepAt);
    if (upload.status !== "UPLOADING")
      events.push({ type: "upload.updated", payload: this.current() });
    return {
      events,
      plan: { roomId: room.id, manifest, ttl, now },
    };
  }

  /**
   * Advance the published prefix and start playback in one transaction.
   * An equal progress report may recover an acknowledgement after reconnect.
   */
  private publish(
    command: Extract<
      UploadCommand,
      { type: "upload.progress" | "upload.complete" }
    >,
    now: number,
    state: UploadState,
  ): Outcome {
    const { video, upload } = state;
    const settings = this.settings;
    const { requestId } = command;
    const events: ServerMessage[] = [];
    const complete = command.type === "upload.complete";
    if (command.type === "upload.progress") {
      const {
        uploadedSegments: count,
        availableDurationSeconds: duration,
        interrupted,
      } = command.payload;
      if (
        count > (upload.totalSegments ?? 0) ||
        count < upload.uploadedSegments ||
        duration < video.availableDurationSeconds ||
        (count === upload.uploadedSegments) !==
          (duration === video.availableDurationSeconds)
      )
        return "INVALID_INPUT";
      this.uploads.progress(
        interrupted
          ? "INTERRUPTED"
          : upload.totalSegments
            ? "UPLOADING"
            : "PROCESSING",
        count,
        duration,
        now,
      );
    } else {
      if (upload.totalSegments !== upload.uploadedSegments)
        return "INVALID_INPUT";
      this.uploads.complete(now);
    }
    if (
      complete ||
      this.current().video.availableDurationSeconds >=
        settings.initialBufferSeconds
    ) {
      this.uploads.setAvailability(
        complete ? "FULLY_AVAILABLE" : "PARTIALLY_AVAILABLE",
      );
      if (state.playback.status === "IDLE") {
        this.repository.savePlayback({
          status: "PLAYING",
          positionSeconds: 0,
          updatedAt: now,
        });
        events.push({ type: "playback.started", payload: this.current() });
      }
    }
    const payload = this.current();
    events.unshift({
      type: complete
        ? "upload.finished"
        : payload.upload.status === "INTERRUPTED"
          ? "upload.interrupted"
          : "upload.updated",
      payload,
    });
    return {
      events,
      reply: {
        type: complete ? "upload.completed" : "upload.progress.accepted",
        requestId,
        payload,
      },
    };
  }
}
