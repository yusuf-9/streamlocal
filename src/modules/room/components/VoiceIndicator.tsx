import { Mic, MicOff } from "lucide-react";
import type { VoiceSession } from "@/shared/contracts/domain";
import type { MicStatus } from "@/shared/contracts/voice";
import type { VoiceView } from "../services/voice-connection";
import { participantVoiceLabel } from "../voice-notice";

const microphoneStatusLabel: Record<MicStatus, string> = {
  MUTED: "Mic muted",
  UNMUTED: "Mic unmuted",
  UNAVAILABLE: "Mic unavailable",
};

/**
 * Shows microphone state, publishing or subscribing progress, and speaking
 * activity for one participant row.
 */
export default function VoiceIndicator({
  session,
  speaking,
  local,
  receiver,
}: {
  session?: VoiceSession;
  speaking: boolean;
  local: VoiceView | null;
  receiver: ReturnType<VoiceView["receivers"]["get"]>;
}) {
  const status = local?.status ?? session?.status;
  const micStatus =
    local?.capture === "available"
      ? local.muted
        ? "MUTED"
        : "UNMUTED"
      : local?.capture === "unavailable"
        ? "UNAVAILABLE"
        : session?.micStatus;

  const micLabel = microphoneStatusLabel[micStatus ?? "UNAVAILABLE"];
  const MicIcon = micStatus === "UNMUTED" ? Mic : MicOff;
  const voiceLabel = participantVoiceLabel({
    status,
    local: local !== null,
    capture: local?.capture,
    published: local?.published,
    creatingSession: local?.creatingSession,
    publicationId: session?.publicationId,
    receiver,
  });

  return (
    <div className="participant-voice">
      <span
        className="participant-mic"
        data-active={micStatus === "UNMUTED"}
        title={micLabel}
      >
        <MicIcon size={15} aria-hidden="true" />
        <span className="sr-only">{micLabel}</span>
      </span>
      {voiceLabel && <span>{voiceLabel}</span>}
      {speaking && <span>Speaking</span>}
    </div>
  );
}
