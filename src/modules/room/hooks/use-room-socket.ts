import { useEffect } from "react";
import { useRoomDependencies } from "../contexts/dependencies.context";

/**
 * Connects the authenticated room socket for the lifetime of the room view and
 * signals an immediate departure when the page is unloaded or refreshed.
 */
export default function useRoomSocket() {
  const { socket } = useRoomDependencies();

  useEffect(() => {
    const disconnect = socket.connect();
    const leave = () => socket.leave();
    const onPageHide = (event: PageTransitionEvent) => {
      // Leaving for the back/forward cache is not a departure.
      if (!event.persisted) leave();
    };

    window.addEventListener("beforeunload", leave);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("pagehide", onPageHide);
      disconnect();
    };
  }, [socket]);
}
