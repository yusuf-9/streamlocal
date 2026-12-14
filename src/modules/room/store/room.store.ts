import { createStore, type StoreApi } from "zustand/vanilla";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import type { ServerMessage } from "@/shared/contracts/realtime";

type MembershipEvent = Extract<
  ServerMessage,
  {
    type:
      | "participant.joined"
      | "participant.connected"
      | "participant.disconnected"
      | "participant.left"
      | "host.changed";
  }
>;

export interface RoomState {
  readonly snapshot: RoomSnapshot | null;
  applySnapshot(snapshot: RoomSnapshot): void;
  applyMembership(event: MembershipEvent): void;
  reset(): void;
}

/**
 * Creates an isolated room projection. Reconnection replaces server-derived
 * data wholesale, then incremental events update the current projection.
 */
export function createRoomStore(): StoreApi<RoomState> {
  return createStore<RoomState>()((set) => ({
    snapshot: null,
    applySnapshot: (snapshot) => set({ snapshot }),
    applyMembership: (event) =>
      set(({ snapshot }) =>
        snapshot ? { snapshot: reduceMembership(snapshot, event) } : {},
      ),
    reset: () => set({ snapshot: null }),
  }));
}

/**
 * Applies membership frames without deriving host or participant authority on
 * the client. Disconnected reservations stay visible until the server removes them.
 */
function reduceMembership(
  snapshot: RoomSnapshot,
  event: MembershipEvent,
): RoomSnapshot {
  const { participants } = snapshot;
  switch (event.type) {
    case "host.changed":
      return {
        ...snapshot,
        room: {
          ...snapshot.room,
          hostParticipantId: event.payload.participantId,
        },
      };
    case "participant.joined":
      return { ...snapshot, participants: [...participants, event.payload] };
    case "participant.left":
      return {
        ...snapshot,
        participants: participants.filter(
          ({ id }) => id !== event.payload.participantId,
        ),
      };
    case "participant.connected":
    case "participant.disconnected":
      return {
        ...snapshot,
        participants: participants.map((member) => {
          if (member.id !== event.payload.participantId) return member;
          return event.type === "participant.connected"
            ? { ...member, status: "CONNECTED", disconnectedAt: null }
            : {
                ...member,
                status: "DISCONNECTED",
                disconnectedAt: event.payload.disconnectedAt,
              };
        }),
      };
  }
}
