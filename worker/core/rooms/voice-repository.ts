import { z } from "zod";
import {
  uuidSchema,
  timestampSchema,
  type VoiceSession,
} from "../../../src/shared/contracts/domain";
import {
  micStatusSchema,
  voiceMidSchema,
} from "../../../src/shared/contracts/voice";

const base = z.object({
  id: uuidSchema,
  participantId: uuidSchema,
  sessionId: z.string().min(1),
  mid: voiceMidSchema.nullable(),
  updatedAt: timestampSchema,
  status: z.enum([
    "SESSION_CREATED",
    "ALLOCATING",
    "AWAITING_ANSWER",
    "ANSWERING",
    "CONNECTING",
    "CONNECTED",
  ]),
});
const publisher = base.extend({
  type: z.literal("PUBLISHER"),
  publicationId: z.null(),
  micStatus: micStatusSchema,
});
const subscriber = base.extend({
  type: z.literal("SUBSCRIBER"),
  publicationId: uuidSchema,
  micStatus: z.null(),
});
export type Publisher = z.infer<typeof publisher>;
export type Subscriber = z.infer<typeof subscriber>;
export type MediaSession = Publisher | Subscriber;

const projection = `SELECT id,participant_id AS participantId,type,publisher_session_id AS publicationId,
 sfu_session_id AS sessionId,mid,status,mic_status AS micStatus,updated_at AS updatedAt FROM voice_media_sessions`;

/**
 * Both directions share one lifecycle record per peer. Only established
 * publisher identifiers can enter public summaries and room snapshots.
 */
export class VoiceRepository {
  constructor(private readonly storage: DurableObjectStorage) {}

  /**
   * A listener without a microphone does not create a public session.
   */
  snapshot(): VoiceSession[] {
    return this.storage.sql
      .exec(projection + " WHERE type='PUBLISHER'")
      .toArray()
      .map((row) => this.project(publisher.parse(row)));
  }

  /**
   * Hide the track locator until this exact publisher confirms WebRTC.
   */
  project(session: Publisher): VoiceSession {
    const { participantId, micStatus, updatedAt } = session;
    const connected = session.status === "CONNECTED";
    return {
      participantId,
      micStatus,
      updatedAt,
      status: connected ? "CONNECTED" : "CONNECTING",
      publicationId: connected ? session.id : null,
    };
  }

  /**
   * Look up the authenticated publisher, including a pending negotiation.
   */
  find(participantId: string): Publisher | null {
    const [row] = this.storage.sql
      .exec(
        projection + " WHERE type='PUBLISHER' AND participant_id=?",
        participantId,
      )
      .toArray();
    return row ? publisher.parse(row) : null;
  }

  /**
   * Resolve a subscriber's foreign key to the provider publishing session.
   */
  publisherById(id: string): Publisher | null {
    const [row] = this.storage.sql
      .exec(projection + " WHERE type='PUBLISHER' AND id=?", id)
      .toArray();
    return row ? publisher.parse(row) : null;
  }

  /**
   * Resolve one receiving attempt scoped to its authenticated listener.
   */
  receiver(participantId: string, publicationId: string): Subscriber | null {
    const [row] = this.storage.sql
      .exec(
        projection + " WHERE participant_id=? AND publisher_session_id=?",
        participantId,
        publicationId,
      )
      .toArray();
    return row ? subscriber.parse(row) : null;
  }

  /**
   * Find all receiving peers, including listen-only participants.
   */
  receivers(participantId: string): Subscriber[] {
    return this.storage.sql
      .exec(
        projection + " WHERE type='SUBSCRIBER' AND participant_id=?",
        participantId,
      )
      .toArray()
      .map((row) => subscriber.parse(row));
  }

  /**
   * Find all receivers to retire before removing their parent publication.
   */
  listeners(publicationId: string): Subscriber[] {
    return this.storage.sql
      .exec(projection + " WHERE publisher_session_id=?", publicationId)
      .toArray()
      .map((row) => subscriber.parse(row));
  }

  /**
   * Allocate a server-generated attempt or advance its mutable fields.
   */
  save(session: MediaSession): void {
    this.storage.sql.exec(
      `INSERT INTO voice_media_sessions(id,participant_id,type,publisher_session_id,sfu_session_id,mid,status,mic_status,updated_at)
 VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET mid=excluded.mid,status=excluded.status,mic_status=excluded.mic_status,updated_at=excluded.updated_at`,
      session.id,
      session.participantId,
      session.type,
      session.publicationId,
      session.sessionId,
      session.mid,
      session.status,
      session.micStatus,
      session.updatedAt,
    );
  }

  /**
   * Return false when a late provider result belongs to a retired peer.
   */
  remove(session: MediaSession): boolean {
    return (
      this.storage.sql.exec(
        "DELETE FROM voice_media_sessions WHERE id=?",
        session.id,
      ).rowsWritten === 1
    );
  }
}
