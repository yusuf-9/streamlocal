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
});

export type StoredVoiceSession = z.infer<typeof storedSessionSchema>;

const receiverSchema = z.object({
  participantId: uuidSchema,
  publisherId: uuidSchema,
  publicationId: uuidSchema,
  subscriptionId: uuidSchema,
  sessionId: z.string().min(1),
  mid: voiceMidSchema.nullable(),
  awaitingAnswer: z.union([z.literal(0), z.literal(1)]),
});
export type StoredReceiver = z.infer<typeof receiverSchema>;

const receiverProjection = `SELECT participant_id AS participantId, publisher_id AS publisherId,
  publication_id AS publicationId, subscription_id AS subscriptionId, sfu_session_id AS sessionId,
  mid, awaiting_answer AS awaitingAnswer FROM voice_subscriptions WHERE participant_id=?`;

const projection = `SELECT participant_id AS participantId, sfu_session_id AS sessionId,
  publication_id AS publicationId, audio_mid AS mid, pending_track_id AS pendingTrackId,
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
      status,
      micStatus,
      updatedAt,
    } = session;
    this.storage.sql.exec(
      `INSERT INTO voice_sessions (participant_id, sfu_session_id, publication_id, audio_mid, pending_track_id, status, mic_status, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (participant_id) DO UPDATE SET
         sfu_session_id = excluded.sfu_session_id, publication_id = excluded.publication_id,
         audio_mid = excluded.audio_mid, pending_track_id = excluded.pending_track_id,
         status = excluded.status, mic_status = excluded.mic_status, updated_at = excluded.updated_at`,
      participantId,
      sessionId,
      publicationId,
      mid,
      pendingTrackId,
      status,
      micStatus,
      updatedAt,
    );
  }

  /**
   * Receiver mids are only unique within their own SFU session.
   */
  receivers(participantId: string): StoredReceiver[] {
    return this.storage.sql
      .exec(receiverProjection, participantId)
      .toArray()
      .map((row) => receiverSchema.parse(row));
  }

  /**
   * Scope every lookup to the authenticated receiver and one publication.
   */
  receiver(
    participantId: string,
    publicationId: string,
  ): StoredReceiver | null {
    const [row] = this.storage.sql
      .exec(
        receiverProjection + " AND publication_id=?",
        participantId,
        publicationId,
      )
      .toArray();
    return row ? receiverSchema.parse(row) : null;
  }

  /**
   * A publisher can replace its publication while this receiver is offline.
   */
  forPublisher(
    participantId: string,
    publisherId: string,
  ): StoredReceiver | null {
    const [row] = this.storage.sql
      .exec(
        receiverProjection + " AND publisher_id=?",
        participantId,
        publisherId,
      )
      .toArray();
    return row ? receiverSchema.parse(row) : null;
  }

  /**
   * A null mid journals an unresolved allocation before tracks/new runs.
   */
  saveReceiver(receiver: StoredReceiver): void {
    this.storage.sql.exec(
      `INSERT INTO voice_subscriptions
    (participant_id,publisher_id,publication_id,subscription_id,sfu_session_id,mid,awaiting_answer)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(participant_id,publication_id) DO UPDATE SET
    mid=excluded.mid,awaiting_answer=excluded.awaiting_answer
    WHERE subscription_id=excluded.subscription_id AND sfu_session_id=excluded.sfu_session_id`,
      receiver.participantId,
      receiver.publisherId,
      receiver.publicationId,
      receiver.subscriptionId,
      receiver.sessionId,
      receiver.mid,
      receiver.awaitingAnswer,
    );
  }

  /**
   * Only the owning session can drop its receiver, including after a late reply.
   */
  dropReceiver(receiver: StoredReceiver): boolean {
    return (
      this.storage.sql.exec(
        "DELETE FROM voice_subscriptions WHERE participant_id=? AND publication_id=? AND sfu_session_id=?",
        receiver.participantId,
        receiver.publicationId,
        receiver.sessionId,
      ).rowsWritten === 1
    );
  }

  /**
   * Remove the summary after all its receivers have been journaled.
   */
  remove(participantId: string): void {
    this.storage.sql.exec(
      "DELETE FROM voice_sessions WHERE participant_id=?",
      participantId,
    );
  }
}
