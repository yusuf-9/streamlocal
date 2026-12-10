import { z } from "zod";
import { participantSchema } from "../../../src/shared/rest";

export const DEPARTED_RECORD_TYPE = "departed";
export const AUDIO_RECEIVER_RECORD_TYPE = "audio-receiver";
export const CHAT_RECORD_TYPE = "chat";
export const AUDIO_TRACK_NAME = "microphone";
export const CHAT_HISTORY_LIMIT = 500;
export const CHAT_PAGE_SIZE = 50;

/** How long a deliberate page departure can be undone by a refresh. */
export const DEPARTED_RESUME_WINDOW_MS = 30_000;

export const roomParticipantSchema = participantSchema.extend({
  reconnectDeadline: z.number().nullable(),
  audioSessionId: z.string().nullable().default(null),
  microphoneMuted: z.boolean().default(true),
  isSpeaking: z.boolean().default(false),
});

export type RoomParticipant = z.infer<typeof roomParticipantSchema>;

export const departedParticipantSchema = z.object({
  participant: roomParticipantSchema,
  joinedAt: z.number(),
});

export type DepartedParticipant = z.infer<typeof departedParticipantSchema>;

export const chatRecordSchema = z.object({
  id: z.string().uuid(),
  participantId: z.string().uuid(),
  displayName: z.string().min(1).max(40),
  text: z.string().min(1).max(4000),
  createdAt: z.number().int().nonnegative(),
});

export const audioReceiverSchema = z.object({
  sessionId: z.string(),
  publicationSessionIds: z.array(z.string()),
  pending: z.boolean().default(false),
});

export function audioReceiverRecordId(participantId: string): string {
  return `audio-receiver:${participantId}`;
}

export function departedRecordId(participantId: string): string {
  return `${DEPARTED_RECORD_TYPE}:${participantId}`;
}
