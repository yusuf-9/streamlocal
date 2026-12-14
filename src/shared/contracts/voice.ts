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
