import type { Participant, Room } from "../../../src/shared/contracts/domain";
import type { ErrorCode, Result } from "../../../src/shared/contracts/http";
import type { ServerMessage } from "../../../src/shared/contracts/realtime";
import type { Playback } from "./playback";
import type { RoomVoice } from "./voice";
import type { RoomUpload } from "./upload";
import { foldDisplayName } from "./case-folding";
import type { RoomRepository } from "./repository";

/**
 * Applies transactional membership changes using the room's authoritative
 * clock and existing SQL projections. Events describe committed changes.
 */
export class RoomMembership {
  constructor(
    private readonly repository: RoomRepository,
    private readonly capacity: number,
    private readonly graceMs: number,
    private readonly upload: Pick<RoomUpload, "interrupt">,
    private readonly voice: Pick<RoomVoice, "retire">,
    private readonly playback: Pick<Playback, "adopt" | "removeReports">,
  ) {}

  /**
   * Checks capacity and name uniqueness in the same transaction as admission.
   * The caller has already processed overdue reservations for this timestamp.
   */
  admit(
    room: Room,
    id: string,
    name: string,
    now: number,
  ): Result<Participant, ErrorCode> {
    return this.repository.transact(() => {
      const participants = this.repository.participants();
      const key = foldDisplayName(name);
      if (
        participants.some(
          ({ displayName }) => foldDisplayName(displayName) === key,
        )
      )
        return [null, "NAME_TAKEN"];
      if (participants.length >= this.capacity) return [null, "ROOM_FULL"];
      return [this.repository.insertParticipant(room.id, id, name, now), null];
    });
  }

  /**
   * Activates the authorized member and fills an existing vacancy atomically.
   * A replacement for an already connected socket creates no presence event.
   */
  connect(room: Room, member: Participant, now: number): ServerMessage[] {
    return this.repository.transact(() => {
      const events: ServerMessage[] = [];
      if (member.status === "DISCONNECTED") {
        this.repository.setPresence(member.id, "CONNECTED", now);
        events.push({
          type: "participant.connected",
          payload: { participantId: member.id },
        });
      }
      if (room.hostParticipantId === null) {
        this.repository.setHost(member.id);
        this.playback.adopt(member.id, now);
        events.push({
          type: "host.changed",
          payload: { participantId: member.id },
        });
      }
      return events;
    });
  }

  /**
   * Moves missing connections into grace and releases overdue reservations.
   * Ownership changes in the same transaction as the former host's departure.
   */
  reconcile(
    room: Room,
    connected: ReadonlySet<string>,
    now: number,
  ): ServerMessage[] {
    const { events, departed } = this.repository.transact(() => {
      const events: ServerMessage[] = [];
      const departed: string[] = [];
      for (const participant of this.repository.participants()) {
        if (
          participant.status === "CONNECTED" &&
          !connected.has(participant.id)
        ) {
          this.repository.setPresence(participant.id, "DISCONNECTED", now);
          events.push(...this.upload.interrupt(participant.id, now));
          events.push({
            type: "participant.disconnected",
            payload: { participantId: participant.id, disconnectedAt: now },
          });
        } else if (this.deadline(participant) <= now) {
          departed.push(participant.id);
        }
      }
      events.push(...this.depart(room, departed, now));
      return { events, departed };
    });
    // A rolled-back departure still owns its last transient report.
    this.playback.removeReports(departed);
    return events;
  }

  /**
   * Releases a member immediately after an explicit request. The SQL ordering
   * makes succession deterministic even when admission timestamps match.
   */
  leave(room: Room, id: string, now: number): ServerMessage[] {
    const departed = [id];
    const events = this.repository.transact(() =>
      this.depart(room, departed, now),
    );
    this.playback.removeReports(departed);
    return events;
  }

  /**
   * Returns the earliest reservation deadline or room expiry for the alarm.
   */
  nextDeadline(room: Room): number {
    return this.repository
      .participants()
      .reduce(
        (earliest, participant) =>
          Math.min(earliest, this.deadline(participant)),
        room.expiresAt,
      );
  }

  private deadline(participant: Participant): number {
    return participant.status === "DISCONNECTED" &&
      participant.disconnectedAt !== null
      ? participant.disconnectedAt + this.graceMs
      : Infinity;
  }

  /**
   * Retires each member's upload and voice state and adopts the successor's
   * playback anchor inside the caller's membership transaction.
   */
  private depart(
    room: Room,
    ids: readonly string[],
    now: number,
  ): ServerMessage[] {
    const events: ServerMessage[] = ids.flatMap((id) => {
      this.repository.setPresence(id, "LEFT", now);
      return [
        ...this.upload.interrupt(id, now),
        ...this.voice.retire(id, now),
        { type: "participant.left", payload: { participantId: id } },
      ];
    });
    if (
      room.hostParticipantId !== null &&
      ids.includes(room.hostParticipantId)
    ) {
      const successor = this.repository
        .participants()
        .find(({ status }) => status === "CONNECTED");
      const participantId = successor?.id ?? null;
      this.repository.setHost(participantId);
      if (participantId) this.playback.adopt(participantId, now);
      events.push({ type: "host.changed", payload: { participantId } });
    }
    return events;
  }
}
