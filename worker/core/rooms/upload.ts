import {
  videoSchema,
  uploadSchema,
  type Room,
} from "../../../src/shared/contracts/domain";
import {
  SIGNING_WINDOW,
  type Manifest,
  type UploadCommand,
  type UploadState,
  type Grants,
} from "../../../src/shared/contracts/upload";
import type { ServerMessage } from "../../../src/shared/contracts/realtime";
import { objectKey, videoPrefix } from "../../../src/shared/media/names";
import type Config from "../config";
import { signedR2Url } from "../../services/r2-signer";
import type { RoomRepository } from "./repository";

type Outcome =
  | "FORBIDDEN"
  | "INVALID_INPUT"
  | {
      reply: ServerMessage | (() => Promise<ServerMessage>);
      events: ServerMessage[];
    };

/**
 * Owns the single room video. Commands commit aggregate state and cleanup
 * deadlines before any grant can leave the object. Manifest data is transient.
 */
export class RoomUpload {
  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly bucket: R2Bucket,
    private readonly repository: RoomRepository,
    private readonly config: () => Config,
    private readonly randomId: () => string,
  ) {}
  private get sql() {
    return this.storage.sql;
  }

  /**
   * Projects only aggregate, public upload data for the room snapshot.
   */
  snapshot(): UploadState | null {
    const row = this.sql
      .exec(
        `SELECT id,filename,file_size_bytes AS fileSizeBytes,duration_seconds AS durationSeconds,width,height,frame_rate AS frameRate,video_codec AS videoCodec,audio_codec AS audioCodec,has_subtitles AS hasSubtitles,availability,available_duration_seconds AS availableDurationSeconds,created_at AS createdAt FROM videos`,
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
          `SELECT id,video_id AS videoId,participant_id AS participantId,status,total_segments AS totalSegments,uploaded_segments AS uploadedSegments,created_at AS createdAt,updated_at AS updatedAt,completed_at AS completedAt FROM uploads`,
        )
        .one(),
    );
    return { video, upload, playback: this.repository.playback() };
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
    const changed = this.sql.exec(
      "UPDATE uploads SET status='INTERRUPTED', updated_at=? WHERE participant_id=? AND status IN ('PROCESSING','UPLOADING')",
      now,
      id,
    ).rowsWritten;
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
    return this.storage.transactionSync(() =>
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
    const v = command.payload;
    if (v.fileSizeBytes > this.config().app.maxUploadBytes)
      return "INVALID_INPUT";
    if (state) {
      if (
        state.upload.participantId !== participant ||
        state.upload.status === "DISCARDING" ||
        !this.sql
          .exec("SELECT id FROM uploads WHERE start_id=?", v.startId)
          .toArray().length
      )
        return "FORBIDDEN";
    } else {
      const id = this.randomId();
      this.sql.exec(
        `INSERT INTO videos(id,room_id,filename,file_size_bytes,duration_seconds,width,height,frame_rate,video_codec,audio_codec,has_subtitles,availability,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,'UNAVAILABLE',?)`,
        id,
        room.id,
        v.filename,
        v.fileSizeBytes,
        v.durationSeconds,
        v.width,
        v.height,
        v.frameRate,
        v.videoCodec,
        v.audioCodec,
        Number(v.hasSubtitles),
        now,
      );
      this.sql.exec(
        `INSERT INTO uploads(id,video_id,participant_id,status,created_at,updated_at,start_id) VALUES(?,?,?,'PROCESSING',?,?,?)`,
        this.randomId(),
        id,
        participant,
        now,
        now,
        v.startId,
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
      this.sql.exec("UPDATE uploads SET status='DISCARDING',updated_at=?", now);
      this.sql.exec(
        "UPDATE room_playback SET status='IDLE',position_seconds=0,updated_at=?",
        now,
      );
      this.sql.exec(
        "INSERT INTO cleanup_tasks(id,resource_type,resource_identifier,next_retry_at,created_at) VALUES(?,'R2_PREFIX',?,?,?)",
        this.randomId(),
        videoPrefix(room.id, video.id),
        now,
        now,
      );
      events.push({ type: "upload.updated", payload: this.current() });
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
   * Persist the expiry fence first. The caller invokes the returned signing
   * function only after the SQLite transaction has committed.
   */
  private authorize(
    room: Room,
    command: Extract<UploadCommand, { type: "upload.authorize" }>,
    now: number,
    state: UploadState,
  ): Outcome {
    const { video, upload } = state;
    const settings = this.config().app;
    const { requestId } = command;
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
    const signer = this.config().getR2SignerConfig();
    this.sql.exec(
      "UPDATE uploads SET status='UPLOADING',total_segments=?,updated_at=?,sweep_at=MAX(COALESCE(sweep_at,0),?)",
      count,
      now,
      sweepAt,
    );
    if (upload.status !== "UPLOADING")
      events.push({ type: "upload.updated", payload: this.current() });
    return {
      events,
      reply: () =>
        signWindow(this.bucket, room.id, manifest, signer, ttl, now).then(
          (payload): ServerMessage => ({
            type: "upload.authorized",
            requestId,
            payload,
          }),
        ),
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
    const settings = this.config().app;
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
      this.sql.exec(
        "UPDATE uploads SET status=?,uploaded_segments=?,updated_at=?",
        interrupted
          ? "INTERRUPTED"
          : upload.totalSegments
            ? "UPLOADING"
            : "PROCESSING",
        count,
        now,
      );
      this.sql.exec("UPDATE videos SET available_duration_seconds=?", duration);
    } else {
      if (upload.totalSegments !== upload.uploadedSegments)
        return "INVALID_INPUT";
      this.sql.exec(
        "UPDATE uploads SET status='COMPLETED',completed_at=?,updated_at=?",
        now,
        now,
      );
    }
    if (
      complete ||
      this.current().video.availableDurationSeconds >=
        settings.initialBufferSeconds
    ) {
      this.sql.exec(
        "UPDATE videos SET availability=?",
        complete ? "FULLY_AVAILABLE" : "PARTIALLY_AVAILABLE",
      );
      if (state.playback.status === "IDLE") {
        this.sql.exec(
          "UPDATE room_playback SET status='PLAYING',position_seconds=0,updated_at=?",
          now,
        );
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

/**
 * Limit grant fanout per request. Media keys always come from the validated
 * canonical manifest and server-generated room and video identifiers.
 */
async function signWindow(
  bucket: R2Bucket,
  roomId: string,
  m: Manifest,
  signer: ReturnType<Config["getR2SignerConfig"]>,
  ttl: number,
  now: number,
): Promise<Grants> {
  const names: string[] = [m.playlist];
  if (!m.playlistOnly)
    names.push(
      ...m.segments
        .slice(m.offset, m.offset + SIGNING_WINDOW)
        .map((s) => s.name),
    );
  if (!m.playlistOnly && m.offset === 0)
    names.push(m.init, ...(m.subtitle ? [m.subtitle] : []));

  const urls: Record<string, string> = {};
  const etags: Record<string, string> = {};
  await Promise.all(
    names.map(async (name) => {
      const key = objectKey(roomId, m.videoId, name);
      // A never-reused random marker is created only while absent. Bind the
      // grant to a committed ETag, so deletion fences even an in-flight PUT.
      const existing =
        (await bucket.head(key)) ??
        (await bucket.put(key, crypto.randomUUID(), {
          onlyIf: { etagDoesNotMatch: "*" },
          httpMetadata: { cacheControl: "no-store" },
        })) ??
        (await bucket.head(key));
      if (!existing) throw new Error("Upload marker unavailable");
      etags[name] = existing.httpEtag;
      urls[name] = await signedR2Url({
        ...signer,
        key,
        ifMatch: existing.httpEtag,
        method: "PUT",
        expiresSeconds: ttl,
        now: new Date(now),
      });
    }),
  );
  return {
    videoId: m.videoId,
    urls,
    etags,
    expiresAt: Math.floor(now / 1000) * 1000 + ttl * 1000,
  };
}
