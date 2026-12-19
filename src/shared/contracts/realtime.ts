import { uploadCommands, uploadFrames } from "./upload";
import { z } from "zod";
import {
  chatMessageSchema,
  clientMessageIdSchema,
  participantSchema,
  participantPlaybackSchema,
  roomPlaybackSchema,
  snapshotSchema,
  timestampSchema,
  uuidSchema,
  voiceSessionSchema,
} from "./domain";
import { httpErrorSchema } from "./http";
import {
  iceServerSchema,
  micStatusSchema,
  voiceAnswerSchema,
  voiceMidSchema,
  voiceOfferSchema,
  voiceStatusSchema,
} from "./voice";

export const ROOM_PROTOCOL = "room-v1";

/**
 * Lifecycle requests remain bounded to the M1 limit. Chat needs additional
 * room for the configured 2,000-character body plus JSON escaping and the
 * envelope, so the shared parser admits a larger frame only for chat.send.
 */
export const LIFECYCLE_FRAME_MAX_BYTES = 4096;
export const CHAT_FRAME_MAX_BYTES = 16_384;
export const VOICE_FRAME_MAX_BYTES = 65_536;
export const MANIFEST_FRAME_MAX_BYTES = 524288;

const requestId = z.string().min(1).max(128);
const emptyPayload = z.strictObject({});
const participantId = z.strictObject({ participantId: uuidSchema });

/**
 * A chat submission carries only the idempotency key and plain-text body.
 * Participant identity, message identity and timestamps are assigned at the
 * server boundary.
 */
export const chatSendPayloadSchema = z.strictObject({
  clientMessageId: clientMessageIdSchema,
  body: z.string().min(1),
});

const voiceRequests = {
  "voice.connect": emptyPayload,
  "voice.publish": z.strictObject({
    mid: voiceMidSchema,
    description: voiceOfferSchema,
  }),
  "voice.subscribe": z.strictObject({
    participantId: uuidSchema,
    publicationId: uuidSchema,
    subscriptionId: uuidSchema,
    remove: z.boolean(),
  }),
  "voice.renegotiate": z.strictObject({
    publicationId: uuidSchema,
    subscriptionId: uuidSchema,
    description: voiceAnswerSchema,
  }),
  "voice.turn.credentials": emptyPayload,
  "voice.mute": z.strictObject({ micStatus: micStatusSchema }),
  "voice.status": z.strictObject({ status: voiceStatusSchema }),
} as const;

function voiceRequest<T extends keyof typeof voiceRequests>(type: T) {
  return z.strictObject({
    type: z.literal(type),
    requestId,
    payload: voiceRequests[type],
  });
}

const voiceReplies = {
  "voice.connected": voiceSessionSchema,
  "voice.published": z.strictObject({
    description: voiceAnswerSchema,
    session: voiceSessionSchema,
  }),
  "voice.subscribed": z
    .strictObject({ mid: voiceMidSchema, description: voiceOfferSchema })
    .nullable(),
  "voice.renegotiated": emptyPayload,
  "voice.turn.credentials.issued": z.strictObject({
    iceServers: z.array(iceServerSchema).min(1),
  }),
  "voice.mute.updated": voiceSessionSchema,
  "voice.status.updated": voiceSessionSchema,
} as const;

function voiceReply<T extends keyof typeof voiceReplies>(type: T) {
  return z.strictObject({
    type: z.literal(type),
    requestId,
    payload: voiceReplies[type],
  });
}

const target = z.strictObject({ positionSeconds: z.number().nonnegative() });
function playbackCommand<T extends string>(type: T) {
  return z.strictObject({ type: z.literal(type), requestId, payload: target });
}
export const clientMessageSchema = z.discriminatedUnion("type", [
  ...uploadCommands,
  playbackCommand("playback.play"),
  playbackCommand("playback.pause"),
  playbackCommand("playback.seek"),
  playbackCommand("playback.end"),
  z.strictObject({
    type: z.literal("playback.position"),
    payload: participantPlaybackSchema.pick({
      positionSeconds: true,
      status: true,
    }),
  }),
  z.strictObject({
    type: z.literal("room.leave"),
    requestId,
    payload: emptyPayload,
  }),
  z.strictObject({
    type: z.literal("room.terminate"),
    requestId,
    payload: emptyPayload,
  }),
  voiceRequest("voice.connect"),
  voiceRequest("voice.publish"),
  voiceRequest("voice.subscribe"),
  voiceRequest("voice.renegotiate"),
  voiceRequest("voice.turn.credentials"),
  voiceRequest("voice.mute"),
  voiceRequest("voice.status"),
  z.strictObject({
    type: z.literal("chat.send"),
    requestId,
    payload: chatSendPayloadSchema,
  }),
]);
export const serverMessageSchema = z.discriminatedUnion("type", [
  ...uploadFrames,
  z.strictObject({
    type: z.literal("playback.updated"),
    requestId,
    payload: roomPlaybackSchema,
  }),
  z.strictObject({
    type: z.literal("playback.changed"),
    payload: roomPlaybackSchema,
  }),
  z.strictObject({
    type: z.literal("playback.reset"),
    payload: roomPlaybackSchema,
  }),
  z.strictObject({
    type: z.literal("participant.playback.updated"),
    payload: participantPlaybackSchema,
  }),
  z.strictObject({
    type: z.literal("error"),
    requestId: requestId.optional(),
    payload: httpErrorSchema,
  }),
  z.strictObject({ type: z.literal("room.snapshot"), payload: snapshotSchema }),
  z.strictObject({
    type: z.literal("room.left"),
    requestId,
    payload: emptyPayload,
  }),
  z.strictObject({
    type: z.literal("room.terminated"),
    requestId,
    payload: emptyPayload,
  }),
  z.strictObject({
    type: z.literal("participant.joined"),
    payload: participantSchema,
  }),
  z.strictObject({
    type: z.literal("participant.connected"),
    payload: participantId,
  }),
  z.strictObject({
    type: z.literal("participant.disconnected"),
    payload: participantId.extend({ disconnectedAt: timestampSchema }),
  }),
  z.strictObject({
    type: z.literal("participant.left"),
    payload: participantId,
  }),
  z.strictObject({
    type: z.literal("host.changed"),
    payload: z.strictObject({ participantId: uuidSchema.nullable() }),
  }),
  z.strictObject({
    type: z.literal("chat.sent"),
    requestId,
    payload: chatMessageSchema,
  }),
  z.strictObject({
    type: z.literal("chat.message"),
    payload: chatMessageSchema,
  }),
  voiceReply("voice.connected"),
  voiceReply("voice.published"),
  voiceReply("voice.subscribed"),
  voiceReply("voice.renegotiated"),
  voiceReply("voice.turn.credentials.issued"),
  voiceReply("voice.mute.updated"),
  voiceReply("voice.status.updated"),
  z.strictObject({
    type: z.literal("voice.track.published"),
    payload: voiceSessionSchema,
  }),
  z.strictObject({
    type: z.literal("voice.track.removed"),
    payload: voiceSessionSchema,
  }),
  z.strictObject({
    type: z.literal("voice.participant.updated"),
    payload: voiceSessionSchema,
  }),
  z.strictObject({
    type: z.literal("room.closed"),
    payload: z.strictObject({ reason: z.enum(["EXPIRED", "TERMINATED"]) }),
  }),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type PlaybackCommand = Extract<
  ClientMessage,
  { type: `playback.${string}`; requestId: string }
>;
export type PlaybackInput =
  | Omit<PlaybackCommand, "requestId">
  | Extract<ClientMessage, { type: "playback.position" }>;
export type ServerMessage = z.infer<typeof serverMessageSchema>;
export type ChatSendPayload = z.infer<typeof chatSendPayloadSchema>;
export type VoiceCommand = Extract<ClientMessage, { type: `voice.${string}` }>;
export type VoiceReply = Extract<
  ServerMessage,
  { type: keyof typeof voiceReplies }
>;
export type VoiceRequest = {
  [T in VoiceCommand["type"]]: Omit<
    Extract<VoiceCommand, { type: T }>,
    "requestId"
  >;
}[VoiceCommand["type"]];
type FrameResult =
  { ok: true; message: ClientMessage } | { ok: false; requestId?: string };

function requestFrameLimit(type: ClientMessage["type"]): number {
  if (type === "upload.authorize") return MANIFEST_FRAME_MAX_BYTES;
  if (type.startsWith("voice.")) return VOICE_FRAME_MAX_BYTES;
  return type === "chat.send"
    ? CHAT_FRAME_MAX_BYTES
    : LIFECYCLE_FRAME_MAX_BYTES;
}

function frameError(input: unknown): FrameResult {
  const correlation = z.object({ requestId }).safeParse(input);
  return correlation.success
    ? { ok: false, requestId: correlation.data.requestId }
    : { ok: false };
}

/**
 * Validates frame size and schema before dispatch.
 * Malformed requests can still receive a correlated error when their request ID
 * is valid. Binary, non-JSON and oversized frames are rejected without closing
 * the connection.
 */
export function parseClientFrame(frame: string | ArrayBuffer): FrameResult {
  if (typeof frame !== "string" || frame.length > MANIFEST_FRAME_MAX_BYTES)
    return { ok: false };
  const bytes = new TextEncoder().encode(frame).byteLength;
  if (bytes > MANIFEST_FRAME_MAX_BYTES) return { ok: false };
  let input: unknown;
  try {
    input = JSON.parse(frame);
  } catch {
    return { ok: false };
  }
  const parsed = clientMessageSchema.safeParse(input);
  if (parsed.success) {
    return bytes > requestFrameLimit(parsed.data.type)
      ? frameError(input)
      : { ok: true, message: parsed.data };
  }
  return frameError(input);
}

export function parseServerFrame(frame: unknown): ServerMessage | null {
  if (typeof frame !== "string") return null;
  try {
    const result = serverMessageSchema.safeParse(JSON.parse(frame));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
