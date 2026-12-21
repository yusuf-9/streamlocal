import { z } from "zod";
import {
  roomPlaybackSchema,
  uploadSchema,
  videoSchema,
  uuidSchema,
  timestampSchema,
} from "./domain";

export const MAX_SEGMENTS = 8192;
export const SIGNING_WINDOW = 32;
const index = z.number().int().nonnegative();
const target = z.strictObject({ videoId: uuidSchema });
const discarded = target.extend({
  playback: roomPlaybackSchema.extend({
    status: z.literal("IDLE"),
    positionSeconds: z.literal(0),
  }),
});
const start = videoSchema
  .omit({
    id: true,
    availability: true,
    availableDurationSeconds: true,
    createdAt: true,
  })
  .extend({
    filename: z.string().min(1).max(512),
    videoCodec: z.enum(["h264", "hevc", "vp9", "av1"]),
    audioCodec: z.enum(["aac", "opus"]).nullable(),
    videoTrack: index,
    audioTrack: index.nullable(),
    subtitleTrack: index.nullable(),
    startId: uuidSchema,
  })
  .refine((value) => {
    const tracks = [
      value.videoTrack,
      value.audioTrack,
      value.subtitleTrack,
    ].filter((v) => v !== null);
    return (
      (value.audioCodec === null) === (value.audioTrack === null) &&
      value.hasSubtitles === (value.subtitleTrack !== null) &&
      new Set(tracks).size === tracks.length
    );
  });
export const manifestSchema = target
  .extend({
    init: z.literal("init.mp4"),
    playlist: z.literal("playlist.m3u8"),
    subtitle: z.literal("captions.vtt").nullable(),
    segments: z
      .array(
        z.strictObject({
          name: z.string(),
          durationSeconds: z.number().positive(),
        }),
      )
      .min(1)
      .max(MAX_SEGMENTS),
    offset: index,
    playlistOnly: z.boolean().optional(),
  })
  .refine(
    ({ segments, offset }) =>
      offset < segments.length &&
      segments.every(
        ({ name }, i) => name === "seg_" + String(i).padStart(3, "0") + ".m4s",
      ),
  );
const state = z.strictObject({
  video: videoSchema,
  upload: uploadSchema,
  playback: roomPlaybackSchema,
});
const grants = z.strictObject({
  videoId: uuidSchema,
  urls: z.record(
    z
      .string()
      .regex(/^(?:init\.mp4|captions\.vtt|playlist\.m3u8|seg_\d{3,4}\.m4s)$/),
    z.url({
      protocol: /^https$/,
      hostname: /^[a-z0-9-]+\.r2\.cloudflarestorage\.com$/,
    }),
  ),
  expiresAt: timestampSchema,
});
const requestId = z.string().min(1).max(128);
function command<T extends string, S extends z.ZodType>(type: T, payload: S) {
  return z.strictObject({ type: z.literal(type), requestId, payload });
}
function event<T extends string, S extends z.ZodType>(type: T, payload: S) {
  return z.strictObject({ type: z.literal(type), payload });
}
export const uploadCommands = [
  command("upload.start", start),
  command("upload.authorize", manifestSchema),
  command(
    "upload.progress",
    target.extend({
      uploadedSegments: index,
      availableDurationSeconds: z.number().nonnegative(),
      interrupted: z.boolean(),
    }),
  ),
  command("upload.complete", target),
  command("upload.discard", target),
] as const;
export const uploadResponses = {
  "upload.start": "upload.started",
  "upload.authorize": "upload.authorized",
  "upload.progress": "upload.progress.accepted",
  "upload.complete": "upload.completed",
  "upload.discard": "upload.discard.accepted",
} as const;
export const uploadFrames = [
  command("upload.started", state),
  command("upload.authorized", grants),
  command("upload.progress.accepted", state),
  command("upload.completed", state),
  command("upload.discard.accepted", discarded),
  event("video.created", state),
  event("upload.updated", state),
  event("upload.interrupted", state),
  event("upload.finished", state),
  event("video.discarded", discarded),
  event("playback.started", state),
] as const;
export type UploadCommand = z.infer<(typeof uploadCommands)[number]>;
export type UploadReply = Extract<
  z.infer<(typeof uploadFrames)[number]>,
  { requestId: string }
>;
export type UploadRequest = {
  [T in UploadCommand["type"]]: Omit<
    Extract<UploadCommand, { type: T }>,
    "requestId"
  >;
}[UploadCommand["type"]];
export type UploadState = z.infer<typeof state>;
export type UploadStart = z.infer<typeof start>;
export type Manifest = z.infer<typeof manifestSchema>;
export type Grants = z.infer<typeof grants>;
