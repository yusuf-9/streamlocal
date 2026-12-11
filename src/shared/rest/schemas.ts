import { z } from "zod";
import { roomVideoSchema } from "./video";

/**
 * Shared REST contracts.
 *
 * Every transport payload is defined once here and inferred into a TypeScript
 * type. Both the Worker router and the browser API client validate against
 * these schemas.
 */

export const participantSchema = z.object({
  id: z.string().uuid(),
  displayName: z.string().min(1).max(40),
  role: z.enum(["host", "viewer"]),
  presence: z.enum(["active", "reconnecting"]),
  microphoneAvailable: z.boolean().nullable(),
  audioSessionId: z.string().min(1).nullable().default(null),
  microphoneMuted: z.boolean().default(true),
  isSpeaking: z.boolean().default(false),
});

export const roomSnapshotSchema = z.object({
  roomId: z.string().uuid(),
  maxParticipants: z.number().int().positive(),
  createdAt: z.number(),
  expiresAt: z.number(),
  hostParticipantId: z.string().uuid(),
  participants: z.array(participantSchema),
  selfParticipantId: z.string().uuid(),
  video: roomVideoSchema.nullable().default(null),
});

export const chatMessageSchema = z.object({
  id: z.string().uuid(),
  participantId: z.string().uuid(),
  displayName: z.string().min(1).max(40),
  text: z.string().min(1).max(4000),
  createdAt: z.number().int().nonnegative(),
});

export const chatHistoryResponseSchema = z.object({
  version: z.literal(1),
  messages: z.array(chatMessageSchema),
  nextCursor: z.string().nullable(),
});

export const publicConfigSchema = z.object({
  version: z.literal(1),
  turnstileSiteKey: z.string().nullable(),
  maxParticipants: z.number().int().positive(),
  maxUploadBytes: z.number().int().positive(),
  roomTtlSeconds: z.number().int().positive(),
  chatMaxLength: z.number().int().positive().max(4000),
  uploadStartBufferSeconds: z.number().int().positive(),
  uploadLowWatermarkSeconds: z.number().int().positive(),
  uploadResumeBufferSeconds: z.number().int().positive(),
});

const roomStatusCounts = {
  version: z.literal(1),
  roomId: z.string().uuid(),
  expiresAt: z.number(),
  participantCount: z.number().int().nonnegative(),
  maxParticipants: z.number().int().positive(),
};

export const roomStatusSchema = z.discriminatedUnion("kind", [
  z.object({
    version: z.literal(1),
    kind: z.literal("joined"),
    snapshot: roomSnapshotSchema,
  }),
  z.object({ ...roomStatusCounts, kind: z.literal("active") }),
  z.object({ ...roomStatusCounts, kind: z.literal("full") }),
  z.object({ ...roomStatusCounts, kind: z.literal("expired") }),
]);

export const createRoomRequestSchema = z.object({
  version: z.literal(1),
  displayName: z
    .string()
    .transform(normalizeDisplayName)
    .pipe(z.string().min(1).max(40)),
  turnstileToken: z.string().min(1).max(4096),
});

export const createRoomResponseSchema = z.object({
  version: z.literal(1),
  roomId: z.string().uuid(),
  inviteUrl: z.string().url(),
  snapshot: roomSnapshotSchema,
  token: z.string().min(1),
});

export const joinRoomRequestSchema = z.object({
  version: z.literal(1),
  displayName: z
    .string()
    .transform(normalizeDisplayName)
    .pipe(z.string().min(1).max(40)),
  microphoneAvailable: z.boolean().default(false),
  turnstileToken: z.string().min(1).max(4096),
});

export const joinRoomResponseSchema = z.object({
  version: z.literal(1),
  snapshot: roomSnapshotSchema,
  token: z.string().min(1),
});

export const iceServerSchema = z.object({
  urls: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  username: z.string().optional(),
  credential: z.string().optional(),
});
export const turnCredentialsResponseSchema = z.object({
  version: z.literal(1),
  iceServers: z.array(iceServerSchema).min(1),
});
export const audioPublishResponseSchema = z.object({
  version: z.literal(1),
  sessionId: z.string().min(1),
  sessionDescription: z.object({
    type: z.enum(["offer", "answer"]),
    sdp: z.string().optional(),
  }),
});
export const audioSubscribeResponseSchema = z.object({
  version: z.literal(1),
  sessionId: z.string().nullable(),
  sessionDescription: z
    .object({ type: z.enum(["offer", "answer"]), sdp: z.string().optional() })
    .nullable(),
  tracks: z.array(
    z.object({ sessionId: z.string(), trackName: z.string(), mid: z.string() }),
  ),
});

export const apiErrorSchema = z.object({
  version: z.literal(1).optional(),
  error: z.object({ code: z.string(), message: z.string() }).optional(),
});

export const roomIdSchema = z.string().uuid();

export type CreateRoomPayload = z.infer<typeof createRoomRequestSchema>;
export type CreateRoomResponse = z.infer<typeof createRoomResponseSchema>;
export type JoinRoomPayload = z.infer<typeof joinRoomRequestSchema>;
export type JoinRoomResponse = z.infer<typeof joinRoomResponseSchema>;
export type ApiErrorPayload = z.infer<typeof apiErrorSchema>;

export function normalizeDisplayName(name: string): string {
  return stripControlCharacters(name.normalize("NFKC"))
    .trim()
    .replace(/\s+/g, " ");
}

function stripControlCharacters(value: string): string {
  return Array.from(value)
    .filter((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint >= 32 && codePoint !== 127;
    })
    .join("");
}
