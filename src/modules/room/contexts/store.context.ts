import { createContext, useContext } from "react";
import type { RoomState, RoomStore } from "../store/room.store";

const RoomStoreContext = createContext<RoomStore | null>(null);

export function useRoomStore<T>(selector: (state: RoomState) => T): T {
  const store = useContext(RoomStoreContext);
  if (!store) {
    throw new Error("useRoomStore must be used within RoomStoreProvider");
  }
  return store(selector);
}

export function useRoomStoreApi(): RoomStore {
  const store = useContext(RoomStoreContext);
  if (!store) {
    throw new Error("useRoomStoreApi must be used within RoomStoreProvider");
  }
  return store;
}

export default RoomStoreContext;
