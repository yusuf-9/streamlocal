import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PublicSettings } from "@/shared/config/settings";
import type { RoomConnection } from "../services/room-connection";
import {
  VideoUploadController,
  type VideoUploadView,
} from "../services/video-upload-controller";
import { useRoomStore, useRoomStoreApi } from "../contexts/store.context";
import type { TrackSelection } from "../services/media-selection";

const INITIAL_VIEW: VideoUploadView = {
  source: null,
  message: "",
  retry: false,
  starting: false,
};

interface VideoUploadBinding {
  view: VideoUploadView;
  inspect: (file?: File) => void;
  clearSelection: () => void;
  selectTrack: (kind: keyof TrackSelection, index: number | null) => void;
  start: () => void;
  retry: () => void;
  discard: () => void;
}

/**
 * Binds a VideoUploadController to the mounted upload card. React supplies
 * connection, settings and the upload sender, then renders the emitted view.
 * Unmount disposes inspection and the active job without leaving the room.
 */
export function useVideoUpload(
  connected: boolean,
  settings: PublicSettings,
  send: RoomConnection["sendUpload"],
): VideoUploadBinding {
  const store = useRoomStoreApi();
  const snapshot = useRoomStore((state) => state.snapshot);
  const controllerRef = useRef<VideoUploadController | null>(null);
  const latest = useRef({ settings, send, snapshot, connected });
  const [view, setView] = useState<VideoUploadView>(INITIAL_VIEW);

  useLayoutEffect(() => {
    latest.current = { settings, send, snapshot, connected };
  });

  useEffect(() => {
    const controller = new VideoUploadController({
      settings: () => latest.current.settings,
      send: (request) => latest.current.send(request),
      snapshot: () => store.getState().snapshot,
      onView: setView,
    });
    controller.update({
      snapshot: latest.current.snapshot,
      connected: latest.current.connected,
    });
    controllerRef.current = controller;
    return () => {
      controllerRef.current = null;
      controller.dispose();
    };
  }, [store]);

  useEffect(() => {
    controllerRef.current?.update({ snapshot, connected });
  }, [connected, snapshot]);

  return {
    view,
    clearSelection: () => controllerRef.current?.clearSelection(),
    inspect: (file) => {
      const controller = controllerRef.current;
      if (!controller) return;
      void (
        file ? controller.inspect(file) : controller.retryInspection()
      ).catch((error: unknown) => {
        if (error instanceof Error)
          console.warn("Video inspection failed.", error.name || "Error");
        else console.error("Video inspection failed with an unexpected value.");
      });
    },
    selectTrack: (kind, index) =>
      controllerRef.current?.selectTrack(kind, index),
    start: () => controllerRef.current?.start(),
    retry: () => controllerRef.current?.retry(),
    discard: () => {
      void controllerRef.current?.discard().catch((error: unknown) => {
        if (error instanceof Error)
          console.warn("Video discard failed.", error.name || "Error");
        else console.error("Video discard failed with an unexpected value.");
      });
    },
  };
}
