import type { AdmissionResponse } from "@/shared/contracts/http";

export interface RoomIdentity {
  admitted(admission: AdmissionResponse): void;
  read(roomId: string): Readonly<AdmissionResponse> | null;
  clear(roomId: string): void;
}

/**
 * Creates one identity store for a single running browser instance.
 * Keep this store in the application composition root. Reloading creates a fresh instance.
 */
export function createRoomIdentity(): RoomIdentity {
  const rooms = new Map<string, Readonly<AdmissionResponse>>();
  return {
    admitted: (admission) => {
      rooms.set(admission.roomId, Object.freeze({ ...admission }));
    },
    read: (roomId) => rooms.get(roomId) ?? null,
    clear: (roomId) => {
      rooms.delete(roomId);
    },
  };
}
