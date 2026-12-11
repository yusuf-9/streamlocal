import { z } from "zod";
import { MEDIA_FILE_PATTERN, MAX_DECLARED_FILES } from "../media/names";

export const roomPlaybackSchema = z.object({
  status: z.enum(["idle", "playing", "paused", "waiting-for-upload"]),
  positionSeconds: z.number().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  version: z.number().int().nonnegative(),
});

export const roomVideoSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["uploading", "complete"]),
  originalName: z.string().min(1).max(200),
  durationSeconds: z.number().nonnegative(),
  uploadedThroughSeconds: z.number().nonnegative(),
  segmentCount: z.number().int().nonnegative(),
  uploadedSegments: z.number().int().nonnegative(),
  subtitleAvailable: z.boolean(),
  livePlaylistUrl: z.string().min(1),
  captionsUrl: z.string().min(1).nullable(),
  playback: roomPlaybackSchema,
  bufferingParticipantIds: z.array(z.string().uuid()),
  hostDisconnectedDeadline: z.number().int().nullable(),
});

export const declaredFileSchema = z.object({
  name: z.string().regex(MEDIA_FILE_PATTERN),
  duration: z.number().nonnegative(),
});

export const createVideoRequestSchema = z.object({
  version: z.literal(1),
  originalName: z.string().min(1).max(200),
  inputSizeBytes: z.number().int().positive(),
  fingerprint: z.string().min(1).max(256),
  selectedVideoStream: z.number().int().nonnegative(),
  selectedAudioStream: z.number().int().nonnegative(),
  selectedSubtitleStream: z.number().int().nonnegative().nullable(),
  files: z.array(declaredFileSchema).min(2).max(MAX_DECLARED_FILES),
});

export const signedMediaFileSchema = z.object({
  name: z.string().regex(MEDIA_FILE_PATTERN),
  duration: z.number().nonnegative(),
  contentType: z.string().min(1),
  uploadUrl: z.string().url(),
  playbackUrl: z.string().min(1),
});

export const createVideoResponseSchema = z.object({
  version: z.literal(1),
  videoId: z.string().uuid(),
  files: z.array(signedMediaFileSchema).min(2),
  livePlaylistUrl: z.string().min(1),
});

export const resumeVideoRequestSchema = z.object({
  version: z.literal(1),
  fingerprint: z.string().min(1).max(256),
});

export const resumeVideoResponseSchema = z.object({
  version: z.literal(1),
  videoId: z.string().uuid(),
  missing: z.array(signedMediaFileSchema),
  livePlaylistUrl: z.string().min(1),
});

export type RoomPlayback = z.infer<typeof roomPlaybackSchema>;
export type RoomVideo = z.infer<typeof roomVideoSchema>;
export type CreateVideoRequest = z.infer<typeof createVideoRequestSchema>;
export type CreateVideoResponse = z.infer<typeof createVideoResponseSchema>;
export type ResumeVideoRequest = z.infer<typeof resumeVideoRequestSchema>;
export type ResumeVideoResponse = z.infer<typeof resumeVideoResponseSchema>;
export type SignedMediaFile = z.infer<typeof signedMediaFileSchema>;
