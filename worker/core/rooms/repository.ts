import { z } from "zod";
import {
  chatMessageSchema,
  participantStatusSchema,
  participantSchema,
  roomPlaybackSchema,
  type ChatMessage,
  type Participant,
  type RoomPlayback,
  roomSchema,
  timestampSchema,
  type Room,
} from "../../../src/shared/contracts/domain";
import { CleanupRepository } from "./cleanup-repository";
import { currentRoomSchemaVersion, roomMigrations } from "./schema";

export interface InitialRoom {
  readonly roomId: string;
  readonly name: string;
  readonly participantId: string;
  readonly displayName: string;
  readonly createdAt: number;
  readonly expiresAt: number;
}

export interface NewChatMessage {
  readonly id: string;
  readonly participantId: string;
  readonly clientMessageId: string;
  readonly body: string;
  readonly createdAt: number;
}

const membershipSchema = z.object({
  id: roomSchema.shape.id,
  status: participantStatusSchema,
  disconnectedAt: timestampSchema.nullable(),
});
export type Membership = z.infer<typeof membershipSchema>;

const mediaSchema = z.object({
  hasSubtitles: z.union([z.literal(0), z.literal(1)]).transform(Boolean),
  availability: z.enum([
    "UNAVAILABLE",
    "PARTIALLY_AVAILABLE",
    "FULLY_AVAILABLE",
  ]),
  uploadedSegments: z.number().int().nonnegative(),
  status: z.enum([
    "PROCESSING",
    "UPLOADING",
    "INTERRUPTED",
    "COMPLETED",
    "DISCARDING",
  ]),
});

/**
 * Reads only the recognized application schema and maps rows to domain values.
 *
 * The constructor and lookup paths do not create a database schema. Initial
 * DDL and room rows commit together only when initialization succeeds.
 */
export class RoomRepository {
  constructor(private readonly storage: DurableObjectStorage) {}

  private schemaVersion(): number | null {
    const catalog = this.storage.sql
      .exec<{ name: string }>(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('schema_migrations', 'room_data', 'room_records', 'rooms')",
      )
      .toArray()
      .map(({ name }) => name);
    if (catalog.includes("room_data") || catalog.includes("room_records"))
      return null;
    if (!catalog.includes("schema_migrations"))
      return catalog.includes("rooms") ? null : 0;
    const rows = this.storage.sql
      .exec<{ version: number }>(
        "SELECT version FROM schema_migrations ORDER BY version",
      )
      .toArray();
    if (
      rows.length === 0 ||
      rows.some(({ version }, index) => version !== index + 1)
    )
      return null;
    return rows.length;
  }

  /**
   * Migrates recognized existing rooms atomically. An unknown or empty lookup
   * remains read-only, as does an already current database.
   */
  private prepareExistingRoom(): boolean {
    const version = this.schemaVersion();
    if (version === null || version === 0 || version > currentRoomSchemaVersion)
      return false;
    if (version < currentRoomSchemaVersion) {
      this.storage.transactionSync(() => this.applyMigrationsAfter(version));
    }
    return true;
  }

  private applyMigrationsAfter(version: number): void {
    const sql = this.storage.sql;
    for (const migration of roomMigrations) {
      if (migration.version <= version) continue;
      if (migration.version === 6) this.retireIndependentSessions();
      if (migration.version === 5) this.retireSharedVoiceSessions();
      for (const statement of migration.statements) sql.exec(statement);
      sql.exec(
        "INSERT INTO schema_migrations (version) VALUES (?)",
        migration.version,
      );
    }
  }

  /**
   * Version 5 cannot reuse a shared transport as a dedicated receiver.
   * Journal all old mids and uncertain allocations before dropping the mappings.
   */
  private retireSharedVoiceSessions(): void {
    const sql = this.storage.sql;
    const cleanup = new CleanupRepository(sql, () => crypto.randomUUID());
    const sessions = sql
      .exec<{
        participant_id: string;
        sfu_session_id: string;
        audio_mid: string | null;
        pending_track_id: string | null;
        awaiting_answer: number;
        updated_at: number;
      }>("SELECT * FROM voice_sessions WHERE sfu_session_id IS NOT NULL")
      .toArray();
    for (const row of sessions) {
      const mids = sql
        .exec<{ mid: string }>(
          "SELECT mid FROM voice_subscriptions WHERE participant_id=?",
          row.participant_id,
        )
        .toArray()
        .map(({ mid }) => mid);
      if (row.audio_mid) mids.push(row.audio_mid);
      cleanup.queueVoice(
        {
          sessionId: row.sfu_session_id,
          mids,
          pendingTrackId: row.awaiting_answer
            ? undefined
            : (row.pending_track_id ?? undefined),
        },
        row.updated_at,
      );
    }
  }

  /**
   * Older clients cannot identify or confirm the new attempts. Transfer
   * every existing provider allocation to durable cleanup before cutover.
   */
  private retireIndependentSessions(): void {
    const sql = this.storage.sql;
    const cleanup = new CleanupRepository(sql, () => crypto.randomUUID());
    const rows = sql
      .exec<{
        session_id: string;
        mid: string | null;
        pending: string | null;
        updated_at: number;
      }>(
        `
    SELECT sfu_session_id AS session_id,audio_mid AS mid,pending_track_id AS pending,updated_at FROM voice_sessions WHERE sfu_session_id IS NOT NULL
    UNION ALL
    SELECT s.sfu_session_id,s.mid,CASE WHEN s.mid IS NULL THEN s.publication_id END,v.updated_at
    FROM voice_subscriptions s JOIN voice_sessions v ON v.participant_id=s.participant_id`,
      )
      .toArray();
    for (const row of rows)
      cleanup.queueVoice(
        {
          sessionId: row.session_id,
          mids: row.mid ? [row.mid] : [],
          pendingTrackId: row.pending ?? undefined,
        },
        row.updated_at,
      );
  }

  findRoom(): Room | null {
    if (!this.prepareExistingRoom()) return null;
    const row = this.storage.sql
      .exec(
        `SELECT id, name, status, created_at AS createdAt, expires_at AS expiresAt,
        host_participant_id AS hostParticipantId FROM rooms LIMIT 1`,
      )
      .toArray()[0];
    return row ? roomSchema.parse(row) : null;
  }

  /**
   * Creates a room in a pristine object. A legacy, unsupported or already
   * initialized object returns false and retains its existing data.
   */
  initialize(input: InitialRoom): boolean {
    return this.storage.transactionSync(() => {
      const version = this.schemaVersion();
      if (version === null || version !== 0) return false;
      const sql = this.storage.sql;
      sql.exec(
        "CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY NOT NULL)",
      );
      this.applyMigrationsAfter(version);
      sql.exec(
        "INSERT INTO rooms (id, name, status, created_at, expires_at) VALUES (?, ?, 'ACTIVE', ?, ?)",
        input.roomId,
        input.name,
        input.createdAt,
        input.expiresAt,
      );
      this.insertParticipant(
        input.roomId,
        input.participantId,
        input.displayName,
        input.createdAt,
      );
      sql.exec(
        "UPDATE rooms SET host_participant_id = ? WHERE id = ?",
        input.participantId,
        input.roomId,
      );
      sql.exec(
        "INSERT INTO room_playback (room_id, status, updated_at) VALUES (?, 'IDLE', ?)",
        input.roomId,
        input.createdAt,
      );
      return true;
    });
  }

  findMembership(roomId: string, participantId: string): Membership | null {
    if (this.schemaVersion() !== currentRoomSchemaVersion) return null;
    const row = this.storage.sql
      .exec(
        "SELECT id, status, disconnected_at AS disconnectedAt FROM participants WHERE room_id = ? AND id = ?",
        roomId,
        participantId,
      )
      .toArray()[0];
    return row ? membershipSchema.parse(row) : null;
  }

  /**
   * Groups synchronous SQLite mutations for a single lifecycle operation.
   * Consumers publish the returned changes only after the transaction commits.
   */
  transact<T>(operation: () => T): T {
    return this.storage.transactionSync(operation);
  }

  /**
   * Reads non-departed participants in deterministic admission order.
   * Departed rows remain available for attribution until the room is purged.
   */
  participants(): Participant[] {
    return this.storage.sql
      .exec(
        `SELECT id, display_name AS displayName, status, joined_at AS joinedAt,
       disconnected_at AS disconnectedAt FROM participants
       WHERE status != 'LEFT' ORDER BY joined_at, id`,
      )
      .toArray()
      .map((row) => participantSchema.parse(row));
  }

  /**
   * Reserves membership before the first connection. The admission timestamp
   * also starts the reservation deadline if the browser never connects.
   */
  insertParticipant(
    roomId: string,
    participantId: string,
    displayName: string,
    now: number,
  ): Participant {
    this.storage.sql.exec(
      `INSERT INTO participants (id, room_id, display_name, status, joined_at, disconnected_at)
       VALUES (?, ?, ?, 'DISCONNECTED', ?, ?)`,
      participantId,
      roomId,
      displayName,
      now,
      now,
    );
    return {
      id: participantId,
      displayName,
      status: "DISCONNECTED",
      joinedAt: now,
      disconnectedAt: now,
    };
  }

  /**
   * Records a validated transition, clearing timestamps irrelevant to the new
   * state. The caller checks membership and updates host ownership atomically.
   */
  setPresence(id: string, status: Membership["status"], now: number): void {
    this.storage.sql.exec(
      "UPDATE participants SET status = ?, disconnected_at = ?, left_at = ? WHERE id = ? AND status != 'LEFT'",
      status,
      status === "DISCONNECTED" ? now : null,
      status === "LEFT" ? now : null,
      id,
    );
  }

  /**
   * Changes the single host pointer within the transaction that changes
   * membership, retaining a null pointer while no connected successor exists.
   */
  setHost(id: string | null): void {
    this.storage.sql.exec("UPDATE rooms SET host_participant_id = ?", id);
  }

  /**
   * Replaces the sole durable host anchor before any acknowledgement.
   */
  savePlayback({ status, positionSeconds, updatedAt }: RoomPlayback) {
    this.storage.sql.exec(
      "UPDATE room_playback SET status=?,position_seconds=?,updated_at=?",
      status,
      positionSeconds,
      updatedAt,
    );
  }

  /**
   * Projects the initial authoritative playback record for the room snapshot.
   * Missing playback indicates an inconsistent initialized room.
   */
  playback(): RoomPlayback {
    return roomPlaybackSchema.parse(
      this.storage.sql
        .exec(
          "SELECT status, position_seconds AS positionSeconds, updated_at AS updatedAt FROM room_playback",
        )
        .one(),
    );
  }

  /**
   * Reads the complete room-lifetime chat history in authoritative order.
   * Departed participants remain joined so historical attribution is retained.
   * The ID is the deterministic tie-breaker when timestamps are equal.
   */
  chatMessages(): ChatMessage[] {
    if (this.schemaVersion() !== currentRoomSchemaVersion) return [];
    return this.storage.sql
      .exec(
        `SELECT c.id, c.participant_id AS participantId,
         c.client_message_id AS clientMessageId, p.display_name AS displayName,
         c.body, c.created_at AS createdAt
         FROM chat_messages c
         JOIN participants p ON p.id = c.participant_id
         ORDER BY c.created_at, c.id`,
      )
      .toArray()
      .map((row) => chatMessageSchema.parse(row));
  }

  /**
   * Looks up an earlier submission by its durable idempotency key. A match is
   * returned without writing so retries cannot create a second message.
   */
  findChatMessage(
    participantId: string,
    clientMessageId: string,
  ): ChatMessage | null {
    if (this.schemaVersion() !== currentRoomSchemaVersion) return null;
    const row = this.storage.sql
      .exec(
        `SELECT c.id, c.participant_id AS participantId,
         c.client_message_id AS clientMessageId, p.display_name AS displayName,
         c.body, c.created_at AS createdAt
         FROM chat_messages c
         JOIN participants p ON p.id = c.participant_id
         WHERE c.participant_id = ? AND c.client_message_id = ?`,
        participantId,
        clientMessageId,
      )
      .toArray()[0];
    return row ? chatMessageSchema.parse(row) : null;
  }

  /**
   * Inserts an immutable message and returns the joined domain projection. The
   * caller owns the surrounding transaction and must already have checked that
   * the idempotency key is unused. The unique constraint remains a safety net.
   */
  insertChatMessage(input: NewChatMessage): ChatMessage {
    this.storage.sql.exec(
      `INSERT INTO chat_messages
       (id, participant_id, client_message_id, body, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      input.id,
      input.participantId,
      input.clientMessageId,
      input.body,
      input.createdAt,
    );
    const message = this.findChatMessage(
      input.participantId,
      input.clientMessageId,
    );
    if (!message) throw new Error("Inserted chat message could not be read.");
    return message;
  }

  findMedia(
    roomId: string,
    videoId: string,
  ): z.infer<typeof mediaSchema> | null {
    if (this.schemaVersion() !== currentRoomSchemaVersion) return null;
    const row = this.storage.sql
      .exec(
        `SELECT v.has_subtitles AS hasSubtitles, v.availability, u.uploaded_segments AS uploadedSegments, u.status
      FROM videos v JOIN uploads u ON u.video_id = v.id WHERE v.room_id = ? AND v.id = ? AND v.status='ACTIVE'`,
        roomId,
        videoId,
      )
      .toArray()[0];
    return row ? mediaSchema.parse(row) : null;
  }
}
