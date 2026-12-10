import type { Participant } from "@/shared/rest";

/** Visible roster line. Role and voice state stay readable without a glyph. */
export function personStatusLabel(participant: Participant): string {
  const role = participant.role === "host" ? "Host" : "Guest";
  if (participant.presence === "reconnecting") return `${role} · Reconnecting`;
  if (participant.microphoneAvailable === false) return `${role} · Listening`;
  if (participant.microphoneMuted) return `${role} · Muted`;
  if (participant.isSpeaking) return `${role} · Speaking`;
  return role;
}
