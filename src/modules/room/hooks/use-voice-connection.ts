import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { PublicSettings } from "@/shared/config/settings";
import type { RoomConnection } from "../services/room-connection";
import { VoiceConnection, type VoiceView } from "../services/voice-connection";
import { useRoomStore } from "../contexts/store.context";

const captureToasts: Record<NonNullable<VoiceView["captureIssue"]>, string> = {
  denied: "Microphone permission denied. You can still listen.",
  missing: "No microphone detected. You can still listen.",
  "in-use": "Microphone busy or inaccessible. You can still listen.",
  disconnected: "Microphone disconnected. You can still listen.",
  unavailable: "Microphone unavailable. You can still listen to others.",
};

/**
 * Shows voice failure and microphone-unavailable toasts when the emitted
 * view enters those states. Repeated updates of the same state stay silent.
 */
function presentVoiceViewChange(
  previous: VoiceView | null,
  next: VoiceView,
): void {
  if (next.status === "FAILED" && previous?.status !== "FAILED")
    toast.error(
      next.voiceMessage ??
        "Voice connection failed. Retry voice or continue listening.",
    );
  if (next.capture === "unavailable" && previous?.capture !== "unavailable")
    toast.error(captureToasts[next.captureIssue ?? "unavailable"]);
}

/**
 * Subscribes React to the admitted room's VoiceConnection. Publication
 * snapshots come from the room store, and a reconnect updates that snapshot
 * without remounting or losing the local mute choice. Unmount, leave and
 * terminal room states dispose capture, playback and the peer connection.
 */
export function useVoiceConnection(
  participantId: string | null,
  settings: PublicSettings,
  request: RoomConnection["sendVoice"],
  connected: boolean,
) {
  const sessions = useRoomStore((state) => state.snapshot?.voiceSessions);
  const connection = useRef<VoiceConnection | null>(null);
  const latest = useRef({ settings, request });
  const [view, setView] = useState<VoiceView | null>(null);

  useLayoutEffect(() => {
    latest.current = { settings, request };
  });

  // VoiceConnection is scoped to the admitted participant. Signaling and
  // settings are read from the latest render so a reconnect does not rebuild
  // the peer or drop mute.
  useEffect(() => {
    if (!participantId) return;
    let previous: VoiceView | null = null;
    const voice = new VoiceConnection({
      participantId,
      get settings() {
        return latest.current.settings;
      },
      request: (command) => latest.current.request(command),
      update: (next) => {
        presentVoiceViewChange(previous, next);
        previous = next;
        setView(next);
      },
    });
    connection.current = voice;
    return () => {
      connection.current = null;
      voice.dispose();
    };
  }, [participantId]);

  useEffect(() => {
    connection.current?.synchronize(connected, sessions ?? []);
  }, [connected, sessions, participantId]);

  return {
    view,
    capture: () => connection.current?.capture(),
    toggleMute: () => connection.current?.toggleMute(),
    retry: () => connection.current?.retry(),
    enableAudio: () => connection.current?.enableAudio(),
  };
}
