import { createContext, useContext } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import type { RoomState } from "../store/room.store";

const RoomStoreContext = createContext<StoreApi<RoomState> | null>(null);

export function useRoomStoreApi(): StoreApi<RoomState> {
  const store = useContext(RoomStoreContext);
  if (!store) throw new Error("Missing room store.");
  return store;
}

export function useRoomStore<T>(selector: (state: RoomState) => T): T {
  return useStore(useRoomStoreApi(), selector);
}

export default RoomStoreContext;
