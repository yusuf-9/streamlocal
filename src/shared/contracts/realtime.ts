import { z } from "zod";
import {
  chatMessageSchema,
  clientMessageIdSchema,
  participantSchema,
  snapshotSchema,
  timestampSchema,
  uuidSchema,
} from "./domain";
import { httpErrorSchema } from "./http";

export const ROOM_PROTOCOL = "room-v1";

/**
 * Lifecycle requests remain bounded to the M1 limit. Chat needs additional
 * room for the configured 2,000-character body plus JSON escaping and the
 * envelope, so the shared parser admits a larger frame only for chat.send.
 */
export const LIFECYCLE_FRAME_MAX_BYTES = 4096;
export const CHAT_FRAME_MAX_BYTES = 16_384;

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

export const clientMessageSchema = z.discriminatedUnion("type", [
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
  z.strictObject({
    type: z.literal("chat.send"),
    requestId,
    payload: chatSendPayloadSchema,
  }),
]);
export const serverMessageSchema = z.discriminatedUnion("type", [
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
  z.strictObject({
    type: z.literal("room.closed"),
    payload: z.strictObject({ reason: z.enum(["EXPIRED", "TERMINATED"]) }),
  }),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type ServerMessage = z.infer<typeof serverMessageSchema>;
export type ChatSendPayload = z.infer<typeof chatSendPayloadSchema>;
type FrameResult =
  { ok: true; message: ClientMessage } | { ok: false; requestId?: string };

function requestFrameLimit(type: ClientMessage["type"]): number {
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
  if (typeof frame !== "string" || frame.length > CHAT_FRAME_MAX_BYTES)
    return { ok: false };
  const bytes = new TextEncoder().encode(frame).byteLength;
  if (bytes > CHAT_FRAME_MAX_BYTES) return { ok: false };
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
