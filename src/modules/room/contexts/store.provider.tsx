import { useState, type PropsWithChildren } from "react";
import { createRoomStore } from "../store/room.store";
import RoomStoreContext from "./store.context";

export default function RoomStoreProvider({ children }: PropsWithChildren) {
  const [store] = useState(createRoomStore);
  return (
    <RoomStoreContext.Provider value={store}>
      {children}
    </RoomStoreContext.Provider>
  );
}
