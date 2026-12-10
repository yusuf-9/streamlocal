import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { Notice } from "@/common/models/notice";
import ApiRequestError from "@/common/models/api-error";
import { errorMessage } from "@/common/utils";
import type { RoomStatus } from "@/shared/rest";
import { useRoomDependencies } from "../contexts/dependencies.context";
import { useRoomStore } from "../contexts/store.context";

/** Coordinates pre-join status, microphone checks, and the join request. */
export default function useRoomEntry(roomId: string) {
  const { api, microphone } = useRoomDependencies();
  const setSnapshot = useRoomStore((state) => state.setSnapshot);
  const [status, setStatus] = useState<RoomStatus | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [micNote, setMicNote] = useState("");

  const refresh = useCallback(async () => {
    try {
      const body = await api.getRoomStatus(roomId);
      setStatus(body);
      if (body.kind === "joined" && body.snapshot) {
        setSnapshot(body.snapshot);
      }
    } catch (error) {
      setNotice({ title: "Room unavailable", detail: errorMessage(error) });
    }
  }, [roomId, api, setSnapshot]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const join = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    setMicNote("");

    let microphoneAvailable = false;
    try {
      microphoneAvailable = await microphone.checkAvailability();
      setMicNote(
        microphoneAvailable
          ? "Microphone permission is ready. Voice calling will be available in the next phase."
          : "No microphone was found. You can still enter as a listener.",
      );
    } catch {
      setMicNote(
        "Microphone access was not granted. You can still enter as a listener.",
      );
    }

    try {
      const joined = await api.joinRoom(roomId, name, microphoneAvailable);
      setSnapshot(joined.snapshot);
    } catch (error) {
      setNotice({ title: "Could not join", detail: errorMessage(error) });
      const code = error instanceof ApiRequestError ? error.code : undefined;
      if (code === "ROOM_FULL") {
        setStatus((current) =>
          current ? { ...current, kind: "full" } : current,
        );
      }
      if (code === "ROOM_EXPIRED") {
        setStatus((current) =>
          current ? { ...current, kind: "expired" } : current,
        );
      }
    } finally {
      setBusy(false);
    }
  };

  return { status, notice, busy, micNote, name, setName, join, refresh };
}
