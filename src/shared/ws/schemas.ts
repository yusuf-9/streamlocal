import { z } from "zod";
import {
  chatMessageSchema,
  participantSchema,
  roomSnapshotSchema,
} from "../rest/schemas";
import { EVENTS, PROTOCOL_VERSION } from "./constants";

/**
 * Versioned room protocol. Objects are strict so an unexpected field is
 * rejected instead of silently ignored.
 */

export const clientToServerMessageSchemas = {
  ROOM_RESUME: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.literal(EVENTS.ROOM_RESUME),
    })
    .strict(),

  PARTICIPANT_LEAVE: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.literal(EVENTS.PARTICIPANT_LEAVE),
    })
    .strict(),

  AUDIO_MUTE: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.literal(EVENTS.AUDIO_MUTE),
      muted: z.boolean(),
    })
    .strict(),
  AUDIO_ACTIVITY: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.literal(EVENTS.AUDIO_ACTIVITY),
      isSpeaking: z.boolean(),
    })
    .strict(),
  CHAT_SEND: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.literal(EVENTS.CHAT_SEND),
      text: z.string().max(4000),
      clientMessageId: z.string().uuid(),
    })
    .strict(),
} as const;

export const serverToClientMessageSchemas = {
  ROOM_SNAPSHOT: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.literal(EVENTS.ROOM_SNAPSHOT),
      snapshot: roomSnapshotSchema,
    })
    .strict(),

  PARTICIPANT: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.enum([
        EVENTS.PARTICIPANT_JOINED,
        EVENTS.PARTICIPANT_UPDATED,
        EVENTS.PARTICIPANT_LEFT,
      ]),
      participant: participantSchema,
    })
    .strict(),

  ERROR: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.literal(EVENTS.ERROR),
      code: z.string(),
      message: z.string(),
      clientMessageId: z.string().uuid().optional(),
    })
    .strict(),
  CHAT_MESSAGE: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.literal(EVENTS.CHAT_MESSAGE),
      message: chatMessageSchema,
      clientMessageId: z.string().uuid().optional(),
    })
    .strict(),
  CHAT_ACK: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.literal(EVENTS.CHAT_ACK),
      clientMessageId: z.string().uuid(),
      message: chatMessageSchema,
    })
    .strict(),
} as const;

export const clientToServerMessageSchema = z.discriminatedUnion("type", [
  clientToServerMessageSchemas.ROOM_RESUME,
  clientToServerMessageSchemas.PARTICIPANT_LEAVE,
  clientToServerMessageSchemas.AUDIO_MUTE,
  clientToServerMessageSchemas.AUDIO_ACTIVITY,
  clientToServerMessageSchemas.CHAT_SEND,
]);

export const serverToClientMessageSchema = z.discriminatedUnion("type", [
  serverToClientMessageSchemas.ROOM_SNAPSHOT,
  serverToClientMessageSchemas.PARTICIPANT,
  serverToClientMessageSchemas.ERROR,
  serverToClientMessageSchemas.CHAT_MESSAGE,
  serverToClientMessageSchemas.CHAT_ACK,
]);

export type ClientToServerMessage = z.infer<typeof clientToServerMessageSchema>;
export type ServerToClientMessage = z.infer<typeof serverToClientMessageSchema>;
export type ParticipantEvent = z.infer<
  typeof serverToClientMessageSchemas.PARTICIPANT
>;

export function validateClientMessage(data: unknown): ClientToServerMessage {
  return clientToServerMessageSchema.parse(data);
}

export function validateServerMessage(data: unknown): ServerToClientMessage {
  return serverToClientMessageSchema.parse(data);
}
