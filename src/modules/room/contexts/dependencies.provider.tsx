import { useMemo, type PropsWithChildren } from "react";
import { useDependencies } from "@/app/contexts/dependency.context";
import MicrophoneService from "../services/microphone";
import RoomSocketService from "../services/room-socket";
import AudioConferenceService from "../services/audio-conference";
import { useRoomStoreApi } from "./store.context";
import RoomDependenciesContext, {
  type RoomDependencies,
} from "./dependencies.context";

type Props = PropsWithChildren<{
  roomId: string;
}>;

/** Room composition root: binds the room store to concrete services. */
export default function RoomDependenciesProvider({ roomId, children }: Props) {
  const { roomsApi } = useDependencies();
  const store = useRoomStoreApi();

  const value = useMemo<RoomDependencies>(() => {
    const microphone = new MicrophoneService();
    return {
      api: roomsApi,
      socket: new RoomSocketService(roomId, roomsApi, store),
      microphone,
      audio: new AudioConferenceService(roomId, roomsApi, microphone),
    };
  }, [roomId, roomsApi, store]);

  return (
    <RoomDependenciesContext.Provider value={value}>
      {children}
    </RoomDependenciesContext.Provider>
  );
}
