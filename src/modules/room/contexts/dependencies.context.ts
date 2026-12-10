import { createContext, useContext } from "react";
import type RoomsApi from "@/common/api/rooms";
import type MicrophoneService from "../services/microphone";
import type RoomSocketService from "../services/room-socket";

export interface RoomDependencies {
  api: RoomsApi;
  socket: RoomSocketService;
  microphone: MicrophoneService;
}

const RoomDependenciesContext = createContext<RoomDependencies | null>(null);

export function useRoomDependencies(): RoomDependencies {
  const dependencies = useContext(RoomDependenciesContext);
  if (!dependencies) {
    throw new Error(
      "useRoomDependencies must be used within RoomDependenciesProvider",
    );
  }
  return dependencies;
}

export default RoomDependenciesContext;
