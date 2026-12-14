import { useEffect, useRef, useState } from "react";
import type { PublicSettings } from "@/shared/config/settings";
import type { VoiceSession } from "@/shared/contracts/domain";
import type { RoomConnection } from "../services/room-connection";
import { VoiceConnection, type VoiceView } from "../services/voice-connection";

/**
 * Keeps voice resources tied to the admitted view. A reconnect updates the
 * publication snapshot without remounting or losing the local mute choice.
 */
export function useVoiceConnection(
  participantId: string | null,
  settings: PublicSettings,
  request: RoomConnection["sendVoice"],
  connected: boolean,
  sessions: VoiceSession[] | undefined,
) {
  const connection = useRef<VoiceConnection | null>(null);
  const [view, setView] = useState<VoiceView | null>(null);

  useEffect(() => {
    if (!participantId) return;
    const voice = new VoiceConnection({
      participantId,
      settings,
      request,
      update: setView,
    });
    connection.current = voice;
    return () => {
      connection.current = null;
      voice.dispose();
    };
  }, [participantId, settings, request]);

  useEffect(() => {
    connection.current?.synchronize(connected, sessions ?? []);
  }, [connected, sessions, participantId, settings, request]);

  return {
    view,
    capture: () => connection.current?.capture(),
    toggleMute: () => connection.current?.toggleMute(),
    retry: () => connection.current?.retry(),
    enableAudio: () => connection.current?.enableAudio(),
  };
}
