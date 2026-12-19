import { z } from "zod";
import {
  uuidSchema,
  voiceSessionSchema,
  type VoiceSession,
} from "../../../src/shared/contracts/domain";
import { voiceMidSchema } from "../../../src/shared/contracts/voice";

const storedSessionSchema = voiceSessionSchema.extend({
  sessionId: z.string().min(1).nullable(),
  mid: voiceMidSchema.nullable(),
  pendingTrackId: uuidSchema.nullable(),
  awaitingAnswer: z.union([z.literal(0), z.literal(1)]),
});

export type StoredVoiceSession = z.infer<typeof storedSessionSchema>;

const projection = `SELECT participant_id AS participantId, sfu_session_id AS sessionId,
  publication_id AS publicationId, audio_mid AS mid, pending_track_id AS pendingTrackId, awaiting_answer AS awaitingAnswer,
  status, mic_status AS micStatus, updated_at AS updatedAt FROM voice_sessions`;

/**
 * Owns recoverable voice state. Provider descriptions and credentials never
 * enter this repository. Snapshots expose only the sanitized projection.
 */
export class VoiceRepository {
  constructor(private readonly storage: DurableObjectStorage) {}

  snapshot(): VoiceSession[] {
    return this.storage.sql
      .exec(projection)
      .toArray()
      .map((row) => this.project(storedSessionSchema.parse(row)));
  }

  project(session: StoredVoiceSession): VoiceSession {
    const { participantId, publicationId, status, micStatus, updatedAt } =
      session;
    return { participantId, publicationId, status, micStatus, updatedAt };
  }

  find(participantId: string): StoredVoiceSession | null {
    const row = this.storage.sql
      .exec(`${projection} WHERE participant_id = ?`, participantId)
      .toArray()[0];
    return row ? storedSessionSchema.parse(row) : null;
  }

  save(session: StoredVoiceSession): void {
    const {
      participantId,
      sessionId,
      publicationId,
      mid,
      pendingTrackId,
      awaitingAnswer,
      status,
      micStatus,
      updatedAt,
    } = session;
    this.storage.sql.exec(
      `INSERT INTO voice_sessions (participant_id, sfu_session_id, publication_id, audio_mid, pending_track_id, awaiting_answer, status, mic_status, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (participant_id) DO UPDATE SET
         sfu_session_id = excluded.sfu_session_id, publication_id = excluded.publication_id,
         audio_mid = excluded.audio_mid, pending_track_id = excluded.pending_track_id,
         awaiting_answer = excluded.awaiting_answer,
         status = excluded.status, mic_status = excluded.mic_status, updated_at = excluded.updated_at`,
      participantId,
      sessionId,
      publicationId,
      mid,
      pendingTrackId,
      awaitingAnswer,
      status,
      micStatus,
      updatedAt,
    );
  }

  /**
   * A rejection clears the pending locator. An abandoned successful exchange
   * leaves both flags set: an answer is outstanding but the requester is gone.
   * Its known mid moves to cleanup, and only replacement can resume negotiation.
   */
  settleAllocation(
    participantId: string,
    sessionId: string,
    trackId: string,
    outcome: "rejected" | "publication" | "subscription",
  ): boolean {
    return (
      this.storage.sql.exec(
        `UPDATE voice_sessions SET pending_track_id=CASE WHEN ? THEN NULL ELSE pending_track_id END,
        awaiting_answer=?,audio_mid=CASE WHEN ? THEN NULL ELSE audio_mid END
      WHERE participant_id=? AND sfu_session_id=? AND pending_track_id=?`,
        Number(outcome === "rejected"),
        Number(outcome !== "rejected"),
        Number(outcome === "publication"),
        participantId,
        sessionId,
        trackId,
      ).rowsWritten === 1
    );
  }

  subscription(participantId: string, publicationId: string): string | null {
    return (
      this.storage.sql
        .exec<{ mid: string }>(
          "SELECT mid FROM voice_subscriptions WHERE participant_id = ? AND publication_id = ?",
          participantId,
          publicationId,
        )
        .toArray()[0]?.mid ?? null
    );
  }

  addSubscription(
    participantId: string,
    publicationId: string,
    mid: string,
  ): void {
    this.storage.transactionSync(() => {
      this.storage.sql.exec(
        "INSERT INTO voice_subscriptions (participant_id, publication_id, mid) VALUES (?, ?, ?)",
        participantId,
        publicationId,
        mid,
      );
      this.storage.sql.exec(
        "UPDATE voice_sessions SET awaiting_answer = 1, pending_track_id = NULL WHERE participant_id = ?",
        participantId,
      );
    });
  }

  dropSubscription(participantId: string, publicationId: string): void {
    this.storage.sql.exec(
      "DELETE FROM voice_subscriptions WHERE participant_id = ? AND publication_id = ?",
      participantId,
      publicationId,
    );
  }

  /**
   * Removes voice discovery data and makes the session's outstanding mids
   * available for durable closure within the caller's transaction.
   */
  remove(session: StoredVoiceSession): string[] {
    const mids = this.storage.sql
      .exec<{ mid: string }>(
        "SELECT mid FROM voice_subscriptions WHERE participant_id = ?",
        session.participantId,
      )
      .toArray()
      .map(({ mid }) => mid);
    this.storage.sql.exec(
      "DELETE FROM voice_subscriptions WHERE participant_id = ?",
      session.participantId,
    );
    this.storage.sql.exec(
      "DELETE FROM voice_sessions WHERE participant_id = ?",
      session.participantId,
    );
    return session.mid === null ? mids : [...mids, session.mid];
  }
}
