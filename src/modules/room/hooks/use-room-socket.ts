import { useEffect, useRef } from "react";
import { useRoomDependencies } from "../contexts/dependencies.context";
import { useRoomStore } from "../contexts/store.context";
import { beforeUnloadAction } from "../services/hls-session";

/**
 * Connects the authenticated room socket for the lifetime of the room view.
 * An active upload warns before navigation and keeps the host session, while
 * pagehide still sends an immediate departure.
 */
export default function useRoomSocket() {
  const { socket } = useRoomDependencies();
  const uploadActive = useRoomStore((state) => state.uploadActive);
  const uploadActiveRef = useRef(uploadActive);

  useEffect(() => {
    uploadActiveRef.current = uploadActive;
  }, [uploadActive]);

  useEffect(() => {
    const disconnect = socket.connect();
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (beforeUnloadAction(uploadActiveRef.current) === "warn") {
        event.preventDefault();
        event.returnValue = "";
        return;
      }
      socket.leave();
    };
    const onPageHide = (event: PageTransitionEvent) => {
      // Leaving for the back/forward cache is not a departure.
      if (!event.persisted) socket.leave();
    };

    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pagehide", onPageHide);
      disconnect();
    };
  }, [socket]);
}
