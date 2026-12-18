import type { Participant } from "@/shared/contracts/domain";

/**
 * Places the current host first, then remaining participants by admission
 * time. Equal admission times are resolved by participant ID.
 */
export function orderParticipants(
  participants: readonly Participant[],
  hostParticipantId: string | null,
): Participant[] {
  const host = participants.find(({ id }) => id === hostParticipantId);
  const guests = participants
    .filter(({ id }) => id !== hostParticipantId)
    .sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id));
  return host ? [host, ...guests] : guests;
}
