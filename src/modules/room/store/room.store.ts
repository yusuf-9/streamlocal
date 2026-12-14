import { createStore, type StoreApi } from "zustand/vanilla";
import type { RoomSnapshot } from "@/shared/contracts/domain";

export interface RoomState {
  readonly snapshot: RoomSnapshot | null;
  applySnapshot(snapshot: RoomSnapshot): void;
  reset(): void;
}

export function createRoomStore(): StoreApi<RoomState> {
  return createStore<RoomState>()((set) => ({
    snapshot: null,
    applySnapshot: (snapshot) => set({ snapshot }),
    reset: () => set({ snapshot: null }),
  }));
}
