import { z } from "zod";
import {
  chatMessageSchema,
  participantSchema,
  roomSnapshotSchema,
} from "../rest/schemas";
import { roomPlaybackSchema } from "../rest/video";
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
  PLAYBACK_PLAY: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.literal(EVENTS.PLAYBACK_PLAY),
    })
    .strict(),
  PLAYBACK_PAUSE: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.literal(EVENTS.PLAYBACK_PAUSE),
    })
    .strict(),
  PLAYBACK_SEEK: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.literal(EVENTS.PLAYBACK_SEEK),
      positionSeconds: z.number().nonnegative(),
    })
    .strict(),
  PLAYBACK_BUFFERING: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.literal(EVENTS.PLAYBACK_BUFFERING),
      buffering: z.boolean(),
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
  PLAYBACK_CHANGED: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.literal(EVENTS.PLAYBACK_CHANGED),
      videoId: z.string().uuid(),
      playback: roomPlaybackSchema,
      uploadedThroughSeconds: z.number().nonnegative(),
    })
    .strict(),
  PLAYBACK_WAITING: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.literal(EVENTS.PLAYBACK_WAITING),
      videoId: z.string().uuid(),
      playback: roomPlaybackSchema,
      uploadedThroughSeconds: z.number().nonnegative(),
    })
    .strict(),
  PLAYBACK_RESUMED: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.literal(EVENTS.PLAYBACK_RESUMED),
      videoId: z.string().uuid(),
      playback: roomPlaybackSchema,
      uploadedThroughSeconds: z.number().nonnegative(),
    })
    .strict(),
  UPLOAD_PROGRESS: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.literal(EVENTS.UPLOAD_PROGRESS),
      videoId: z.string().uuid(),
      status: z.enum(["uploading", "complete"]),
      uploadedThroughSeconds: z.number().nonnegative(),
      uploadedSegments: z.number().int().nonnegative(),
      segmentCount: z.number().int().nonnegative(),
    })
    .strict(),
  UPLOAD_HOST_DISCONNECTED: z
    .object({
      version: z.literal(PROTOCOL_VERSION),
      type: z.literal(EVENTS.UPLOAD_HOST_DISCONNECTED),
      deadlineAt: z.number().int().nullable(),
    })
    .strict(),
} as const;

export const clientToServerMessageSchema = z.discriminatedUnion("type", [
  clientToServerMessageSchemas.ROOM_RESUME,
  clientToServerMessageSchemas.PARTICIPANT_LEAVE,
  clientToServerMessageSchemas.AUDIO_MUTE,
  clientToServerMessageSchemas.AUDIO_ACTIVITY,
  clientToServerMessageSchemas.CHAT_SEND,
  clientToServerMessageSchemas.PLAYBACK_PLAY,
  clientToServerMessageSchemas.PLAYBACK_PAUSE,
  clientToServerMessageSchemas.PLAYBACK_SEEK,
  clientToServerMessageSchemas.PLAYBACK_BUFFERING,
]);

export const serverToClientMessageSchema = z.discriminatedUnion("type", [
  serverToClientMessageSchemas.ROOM_SNAPSHOT,
  serverToClientMessageSchemas.PARTICIPANT,
  serverToClientMessageSchemas.ERROR,
  serverToClientMessageSchemas.CHAT_MESSAGE,
  serverToClientMessageSchemas.CHAT_ACK,
  serverToClientMessageSchemas.PLAYBACK_CHANGED,
  serverToClientMessageSchemas.PLAYBACK_WAITING,
  serverToClientMessageSchemas.PLAYBACK_RESUMED,
  serverToClientMessageSchemas.UPLOAD_PROGRESS,
  serverToClientMessageSchemas.UPLOAD_HOST_DISCONNECTED,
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
