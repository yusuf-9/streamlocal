import type { VoiceStatus } from "@/shared/contracts/voice";
import type { CaptureIssue, VoiceView } from "./services/voice-connection";

const voiceStatusLabel: Record<VoiceStatus, string> = {
  FAILED: "Voice unavailable",
  RECONNECTING: "Voice reconnecting",
  CONNECTED: "Voice connected",
  CONNECTING: "Voice connecting",
};

/**
 * Describes whether a participant can actually be heard yet. A connected
 * session can still be publishing a local microphone or subscribing to
 * someone else's audio.
 */
export function participantVoiceLabel({
  status,
  local,
  capture,
  published,
  publicationId,
  subscribed,
}: {
  status: VoiceStatus | undefined;
  local: boolean;
  capture?: VoiceView["capture"];
  published?: boolean;
  publicationId?: string | null;
  subscribed?: boolean;
}): string | null {
  if (!status) return null;
  if (status !== "CONNECTED") return voiceStatusLabel[status];
  if (local && capture === "pending") return "Voice connecting";
  if (local && capture === "available" && !published) return "Publishing";
  if (!local && publicationId && !subscribed) return "Subscribing";
  return voiceStatusLabel.CONNECTED;
}

/**
 * Explains why capture is unavailable and that listening remains active.
 * Permission and device failures are distinct so the recovery copy is
 * actionable without exposing browser exception details.
 */
export function microphoneNotice(issue: CaptureIssue | null): string {
  switch (issue) {
    case "denied":
      return "Microphone access was denied. You can listen to others, but they cannot hear you. Allow access in your browser, then select Enable microphone.";
    case "missing":
      return "No microphone was found. You can listen to others, but they cannot hear you.";
    case "in-use":
      return "Your microphone is in use or unavailable. You can listen to others, but they cannot hear you.";
    case "disconnected":
      return "Your microphone was disconnected. You can listen to others; select Enable microphone to try again.";
    default:
      return "Microphone is unavailable. You can listen to others, but they cannot hear you.";
  }
}
