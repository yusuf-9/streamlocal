import { z } from "zod";

export const voiceStatusSchema = z.enum([
  "CONNECTING",
  "CONNECTED",
  "RECONNECTING",
  "FAILED",
]);
export const micStatusSchema = z.enum(["UNAVAILABLE", "MUTED", "UNMUTED"]);
export const voiceMidSchema = z.string().min(1).max(64);
export const voiceOfferSchema = z.strictObject({
  type: z.literal("offer"),
  sdp: z.string().min(1).max(48_000),
});
export const voiceAnswerSchema = voiceOfferSchema.extend({
  type: z.literal("answer"),
});

export const iceServerSchema = z.strictObject({
  urls: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  username: z.string().min(1).optional(),
  credential: z.string().min(1).optional(),
});

export type VoiceStatus = z.infer<typeof voiceStatusSchema>;
export type MicStatus = z.infer<typeof micStatusSchema>;

/**
 * Safe WebSocket explanations for voice failures. The stable error code
 * controls recovery independently of this display text.
 */
export const VOICE_FAILURE_MESSAGES = {
  busy: "Another voice request is in progress. Try again shortly.",
  "missing-session": "No voice session is active. Reconnect voice to continue.",
  "pending-track":
    "A previous voice request is unresolved. Reconnect voice to continue.",
  timeout: "The voice service took too long to respond. Try again.",
  network: "The room could not reach the voice service. Try again.",
  limited:
    "The voice service is receiving too many requests. Try again shortly.",
  description:
    "The voice service could not accept the audio connection details. Reconnect voice and try again.",
  transport:
    "The voice service could not establish the audio connection. Try again.",
  notReady: "The voice session is not ready yet. Try again shortly.",
  expired:
    "The voice session is no longer available. Reconnect voice to continue.",
  rejected:
    "The voice service rejected the request. Reconnect voice and try again.",
  invalid:
    "The voice service returned an invalid response. Reconnect voice and try again.",
  unavailable:
    "The voice service is temporarily unavailable. Try again shortly.",
  internal: "The room could not complete the voice request. Try again.",
  turn: "The room could not obtain voice relay credentials. Try again.",
} as const;
