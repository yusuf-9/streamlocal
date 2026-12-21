import { z } from "zod";
import { micStatusSchema, voiceStatusSchema } from "./voice";
import { isWellFormedText } from "../chat/body";

export const uuidSchema = z.uuidv4();
export const timestampSchema = z.number().int().nonnegative();
export const displayNameSchema = z
  .string()
  .refine((value) => !/[\uD800-\uDFFF]/u.test(value))
  .trim()
  .refine((value) => {
    const length = Array.from(value).length;
    return length >= 1 && length <= 30;
  });
export const roomNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine(isWellFormedText);
export const roomStatusSchema = z.enum(["ACTIVE", "TERMINATING"]);
export const participantStatusSchema = z.enum([
  "CONNECTED",
  "DISCONNECTED",
  "LEFT",
]);
export const playbackStatusSchema = z.enum([
  "IDLE",
  "PLAYING",
  "PAUSED",
  "ENDED",
]);
const seconds = z.number().nonnegative();

export const roomSchema = z.strictObject({
  id: uuidSchema,
  name: roomNameSchema,
  status: roomStatusSchema,
  createdAt: timestampSchema,
  expiresAt: timestampSchema,
  hostParticipantId: uuidSchema.nullable(),
});

export const participantSchema = z.strictObject({
  id: uuidSchema,
  displayName: displayNameSchema,
  status: participantStatusSchema.exclude(["LEFT"]),
  joinedAt: timestampSchema,
  disconnectedAt: timestampSchema.nullable(),
});

/**
 * Client message identifiers are opaque idempotency keys. The browser
 * generates a UUID v4, but the contract only bounds the value so that a
 * compatible client may use another sufficiently short identifier.
 */
export const clientMessageIdSchema = z.string().min(1).max(128);

/**
 * Persisted participant-authored chat. Display names are projected from the
 * participant record so that historical attribution survives departure.
 */
export const chatMessageSchema = z.strictObject({
  id: uuidSchema,
  participantId: uuidSchema,
  clientMessageId: clientMessageIdSchema,
  displayName: displayNameSchema,
  body: z.string().min(1).refine(isWellFormedText),
  createdAt: timestampSchema,
});

export const roomPlaybackSchema = z.strictObject({
  status: playbackStatusSchema,
  positionSeconds: seconds,
  updatedAt: timestampSchema,
});

export const videoSchema = z.strictObject({
  id: uuidSchema,
  filename: z.string().min(1),
  fileSizeBytes: z.number().int().positive(),
  durationSeconds: z.number().positive(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  frameRate: z.number().positive(),
  videoCodec: z.string().min(1),
  audioCodec: z.string().min(1).nullable(),
  hasSubtitles: z.boolean(),
  availability: z.enum([
    "UNAVAILABLE",
    "PARTIALLY_AVAILABLE",
    "FULLY_AVAILABLE",
  ]),
  availableDurationSeconds: seconds,
  createdAt: timestampSchema,
});

export const uploadSchema = z.strictObject({
  id: uuidSchema,
  videoId: uuidSchema,
  participantId: uuidSchema,
  status: z.enum([
    "PROCESSING",
    "UPLOADING",
    "INTERRUPTED",
    "COMPLETED",
    "DISCARDING",
  ]),
  totalSegments: z.number().int().nonnegative().nullable(),
  uploadedSegments: z.number().int().nonnegative(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  completedAt: timestampSchema.nullable(),
});

export const voiceSessionSchema = z.strictObject({
  participantId: uuidSchema,
  status: voiceStatusSchema,
  micStatus: micStatusSchema,
  publicationId: uuidSchema.nullable(),
  updatedAt: timestampSchema,
});
export type VoiceSession = z.infer<typeof voiceSessionSchema>;

export const participantPlaybackSchema = z.strictObject({
  participantId: uuidSchema,
  positionSeconds: seconds,
  status: playbackStatusSchema.or(z.literal("BUFFERING")),
  timestamp: timestampSchema,
});
export type ParticipantPlayback = z.infer<typeof participantPlaybackSchema>;

export const snapshotSchema = z.strictObject({
  room: roomSchema,
  selfParticipantId: uuidSchema,
  participants: z.array(participantSchema),
  messages: z.array(chatMessageSchema),
  video: videoSchema.nullable(),
  upload: uploadSchema.nullable(),
  playback: roomPlaybackSchema,
  participantPlaybacks: z.array(participantPlaybackSchema),
  voiceSessions: z.array(voiceSessionSchema),
});

export type Room = z.infer<typeof roomSchema>;
export type RoomSnapshot = z.infer<typeof snapshotSchema>;
export type RoomPlayback = z.infer<typeof roomPlaybackSchema>;
export type Participant = z.infer<typeof participantSchema>;
export type ChatMessage = z.infer<typeof chatMessageSchema>;
export type ClientMessageId = z.infer<typeof clientMessageIdSchema>;
