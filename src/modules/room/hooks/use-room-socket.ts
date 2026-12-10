import { useEffect } from "react";
import { useRoomDependencies } from "../contexts/dependencies.context";

/** Connects the authenticated room socket for the lifetime of the room view. */
export default function useRoomSocket() {
  const { socket } = useRoomDependencies();
  useEffect(() => socket.connect(), [socket]);
}
