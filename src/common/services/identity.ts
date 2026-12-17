import {
  admissionResponseSchema,
  type AdmissionResponse,
} from "@/shared/contracts/http";

export interface RoomIdentity {
  admitted(admission: AdmissionResponse): void;
  read(roomId: string): Readonly<AdmissionResponse> | null;
  clear(roomId: string): void;
}

export interface RoomStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const KEY_PREFIX = "streamlocal.room.";

function storageKey(roomId: string): string {
  return `${KEY_PREFIX}${roomId}`;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "Unknown error";
}

/**
 * Keeps room admissions in the current tab's sessionStorage so a refresh can
 * reconnect with the same JWT. Missing storage falls back to page memory;
 * malformed, mismatched or expired records are discarded. Server membership
 * remains authoritative for whether a stored admission can reconnect.
 */
export function createRoomIdentity(
  storage: RoomStorage | null = null,
  clock: () => number = Date.now,
): RoomIdentity {
  const memory = new Map<string, Readonly<AdmissionResponse>>();

  function discard(roomId: string): void {
    memory.delete(roomId);
    if (!storage) return;
    try {
      storage.removeItem(storageKey(roomId));
    } catch (error: unknown) {
      console.warn(
        "Room session could not be removed from sessionStorage.",
        errorName(error),
      );
    }
  }

  return {
    admitted: (admission) => {
      const parsed = admissionResponseSchema.safeParse(admission);
      if (!parsed.success) throw new Error("Invalid room admission.");
      const record = Object.freeze(parsed.data);
      memory.set(record.roomId, record);
      if (!storage) return;
      try {
        storage.setItem(storageKey(record.roomId), JSON.stringify(record));
      } catch (error: unknown) {
        console.warn(
          "Room session could not be saved to sessionStorage.",
          errorName(error),
        );
      }
    },
    read: (roomId) => {
      const remembered = memory.get(roomId);
      if (remembered) {
        if (remembered.expiresAt <= clock()) {
          discard(roomId);
          return null;
        }
        return remembered;
      }
      if (!storage) return null;
      let raw: string | null;
      try {
        raw = storage.getItem(storageKey(roomId));
      } catch (error: unknown) {
        console.warn(
          "Room session could not be read from sessionStorage.",
          errorName(error),
        );
        return null;
      }
      if (raw === null) return null;
      let value: unknown;
      try {
        value = JSON.parse(raw);
      } catch {
        console.warn("Discarded malformed stored room session.");
        discard(roomId);
        return null;
      }
      const parsed = admissionResponseSchema.safeParse(value);
      if (!parsed.success || parsed.data.roomId !== roomId) {
        console.warn("Discarded invalid stored room session.");
        discard(roomId);
        return null;
      }
      if (parsed.data.expiresAt <= clock()) {
        discard(roomId);
        return null;
      }
      const record = Object.freeze(parsed.data);
      memory.set(roomId, record);
      return record;
    },
    clear: discard,
  };
}
