import { z } from "zod";
import {
  participantSchema,
  snapshotSchema,
  timestampSchema,
  uuidSchema,
} from "./domain";
import { httpErrorSchema } from "./http";

export const ROOM_PROTOCOL = "room-v1";
export const LIFECYCLE_FRAME_MAX_BYTES = 4096;
const requestId = z.string().min(1).max(128);
const emptyPayload = z.strictObject({});
const participantId = z.strictObject({ participantId: uuidSchema });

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
    type: z.literal("room.closed"),
    payload: z.strictObject({ reason: z.enum(["EXPIRED", "TERMINATED"]) }),
  }),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type ServerMessage = z.infer<typeof serverMessageSchema>;
type FrameResult =
  { ok: true; message: ClientMessage } | { ok: false; requestId?: string };

/**
 * Validates frame size and schema before dispatch.
 * Malformed requests can still receive a correlated error when their request ID is valid.
 */
export function parseClientFrame(frame: string | ArrayBuffer): FrameResult {
  if (
    typeof frame !== "string" ||
    frame.length > LIFECYCLE_FRAME_MAX_BYTES ||
    new TextEncoder().encode(frame).byteLength > LIFECYCLE_FRAME_MAX_BYTES
  )
    return { ok: false };
  let input: unknown;
  try {
    input = JSON.parse(frame);
  } catch {
    return { ok: false };
  }
  const parsed = clientMessageSchema.safeParse(input);
  if (parsed.success) return { ok: true, message: parsed.data };
  const correlation = z.object({ requestId }).safeParse(input);
  return correlation.success
    ? { ok: false, requestId: correlation.data.requestId }
    : { ok: false };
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
