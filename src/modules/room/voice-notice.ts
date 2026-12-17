import type { CaptureIssue } from "./services/voice-connection";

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
