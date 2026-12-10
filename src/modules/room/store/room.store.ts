import { create } from "zustand";
import type { Participant, RoomSnapshot } from "@/shared/rest";
import type { ParticipantEventType } from "../types";

export interface RoomState {
  snapshot: RoomSnapshot | null;
  connection: string;
  sessionEnded: boolean;
  setSnapshot: (snapshot: RoomSnapshot) => void;
  setConnection: (connection: string) => void;
  applyParticipant: (
    type: ParticipantEventType,
    participant: Participant,
  ) => void;
  endSession: () => void;
  reset: () => void;
}

/** Store factory. The module provider creates exactly one instance per room. */
export default function createRoomStore() {
  return create<RoomState>((set) => ({
    snapshot: null,
    connection: "Connecting",
    sessionEnded: false,

    setSnapshot: (snapshot) => set({ snapshot, sessionEnded: false }),

    setConnection: (connection) => set({ connection }),

    applyParticipant: (type, participant) =>
      set((state) => {
        if (!state.snapshot) return {};

        const exists = state.snapshot.participants.some(
          (person) => person.id === participant.id,
        );
        const participants =
          type === "participant:left"
            ? state.snapshot.participants.filter(
                (person) => person.id !== participant.id,
              )
            : exists
              ? state.snapshot.participants.map((person) =>
                  person.id === participant.id ? participant : person,
                )
              : [...state.snapshot.participants, participant];
        const hostParticipantId =
          participant.role === "host" && type !== "participant:left"
            ? participant.id
            : state.snapshot.hostParticipantId;

        return {
          snapshot: { ...state.snapshot, participants, hostParticipantId },
        };
      }),

    endSession: () =>
      set({ snapshot: null, sessionEnded: true, connection: "Session ended" }),

    reset: () =>
      set({ snapshot: null, sessionEnded: false, connection: "Connecting" }),
  }));
}

export type RoomStore = ReturnType<typeof createRoomStore>;
