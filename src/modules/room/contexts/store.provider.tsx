import { useMemo, type PropsWithChildren } from "react";
import createRoomStore from "../store/room.store";
import RoomStoreContext from "./store.context";

export default function RoomStoreProvider({ children }: PropsWithChildren) {
  const store = useMemo(() => createRoomStore(() => Date.now()), []);
  return (
    <RoomStoreContext.Provider value={store}>
      {children}
    </RoomStoreContext.Provider>
  );
}
