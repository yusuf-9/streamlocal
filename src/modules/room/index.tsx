import RoomStoreProvider from "./contexts/store.provider";
import RoomDependenciesProvider from "./contexts/dependencies.provider";
import { useRoomStore } from "./contexts/store.context";
import RoomToaster from "./components/room-toaster";
import RoomEntry from "./components/room-entry";
import RoomView from "./components/room-view";

type Props = {
  roomId: string;
};

function RoomContainer({ roomId }: Props) {
  const snapshot = useRoomStore((state) => state.snapshot);
  return snapshot ? (
    <RoomView roomId={roomId} />
  ) : (
    <RoomEntry roomId={roomId} />
  );
}

export default function Room({ roomId }: Props) {
  return (
    <RoomStoreProvider>
      <RoomDependenciesProvider roomId={roomId}>
        <RoomToaster />
        <RoomContainer roomId={roomId} />
      </RoomDependenciesProvider>
    </RoomStoreProvider>
  );
}
