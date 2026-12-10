import { z } from "zod";

export const RoomIdSchema = z.string().uuid();
export const DisplayNameSchema = z.string().trim().min(1).max(32);

export const ParticipantSchema = z.object({
  id: z.string().uuid(),
  name: DisplayNameSchema,
  role: z.enum(["host", "viewer"]),
  status: z.enum(["active", "reconnecting", "listener"]),
  muted: z.boolean(),
  joinedAt: z.number().int(),
});

export const PlaybackSchema = z.object({
  state: z.enum(["idle", "playing", "paused", "waiting-for-upload"]),
  position: z.number().nonnegative(),
  updatedAt: z.number().int(),
  version: z.number().int().nonnegative(),
});

export const VideoSummarySchema = z.object({
  id: z.string().uuid(),
  title: z.string().max(200),
  state: z.enum(["processing", "uploading", "ready", "failed"]),
  duration: z.number().nonnegative(),
  uploadedThrough: z.number().nonnegative(),
  hasSubtitles: z.boolean(),
  livePlaylistUrl: z.string().optional(),
});

export const RoomSnapshotSchema = z.object({
  id: RoomIdSchema,
  status: z.enum(["active", "dormant", "expired"]),
  createdAt: z.number().int(),
  expiresAt: z.number().int(),
  participantLimit: z.number().int().positive(),
  participants: z.array(ParticipantSchema),
  playback: PlaybackSchema,
  video: VideoSummarySchema.nullable(),
  hostReconnectDeadline: z.number().int().nullable(),
});

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    retryable: z.boolean().default(false),
  }),
});

export const CreateRoomRequestSchema = z.object({
  name: DisplayNameSchema,
  turnstileToken: z.string().optional(),
});

export const CreateRoomResponseSchema = z.object({
  roomId: RoomIdSchema,
  participantId: z.string().uuid(),
  roomUrl: z.string(),
  snapshot: RoomSnapshotSchema,
});

export const JoinRoomRequestSchema = z.object({
  name: DisplayNameSchema,
  turnstileToken: z.string().optional(),
});

export const JoinRoomResponseSchema = z.object({
  participantId: z.string().uuid(),
  snapshot: RoomSnapshotSchema,
});

export const CurrentSessionResponseSchema = z.object({
  participantId: z.string().uuid(),
  snapshot: RoomSnapshotSchema,
});

export const UploadFileSchema = z.object({
  name: z.string().regex(/^(init\.mp4|seg_\d{3,}\.m4s|captions\.vtt)$/),
  duration: z.number().nonnegative(),
  size: z.number().int().nonnegative().optional(),
}).superRefine((file, context) => {
  if ((file.name === "init.mp4" || file.name === "captions.vtt") && file.duration !== 0) context.addIssue({ code: "custom", message: "Init and subtitle files must have zero duration." });
  if (file.name.startsWith("seg_") && file.duration <= 0) context.addIssue({ code: "custom", message: "Media segment duration must be positive." });
});

export const StartVideoRequestSchema = z.object({
  title: z.string().trim().min(1).max(200),
  size: z.number().int().positive(),
  duration: z.number().positive(),
  hasSubtitles: z.boolean(),
  files: z.array(UploadFileSchema).min(2).max(5001),
}).superRefine((video, context) => {
  const names = video.files.map((file) => file.name);
  if (new Set(names).size !== names.length) context.addIssue({ code: "custom", path: ["files"], message: "File names must be unique." });
  if (names[0] !== "init.mp4") context.addIssue({ code: "custom", path: ["files"], message: "init.mp4 must be first." });
  const segments = video.files.filter((file) => file.name.startsWith("seg_")).map((file) => file.name).sort((a, b) => Number(a.match(/\d+/)?.[0]) - Number(b.match(/\d+/)?.[0]));
  if (!segments.length || segments.some((name, index) => Number(name.match(/\d+/)?.[0]) !== index)) context.addIssue({ code: "custom", path: ["files"], message: "Segments must be contiguous starting at seg_000.m4s." });
  if (video.hasSubtitles !== names.includes("captions.vtt")) context.addIssue({ code: "custom", path: ["hasSubtitles"], message: "Subtitle metadata does not match the file list." });
  if (names.slice(1).includes("init.mp4")) context.addIssue({ code: "custom", path: ["files"], message: "Only one init.mp4 is allowed." });
});

export const StartVideoResponseSchema = z.object({
  videoId: z.string().uuid(),
});

export const UploadUrlRequestSchema = z.object({ names: z.array(z.string().regex(/^(init\.mp4|seg_\d{3,}\.m4s|captions\.vtt)$/)).min(1).max(100) });

export const SignedUploadUrlsResponseSchema = z.object({
  signedUrls: z.array(z.object({ name: z.string(), url: z.string().url(), contentType: z.string() })),
});

export const TurnCredentialsResponseSchema = z.object({
  iceServers: z.array(z.object({
    urls: z.union([z.string(), z.array(z.string())]),
    username: z.string().optional(),
    credential: z.string().optional(),
  })),
});

export const ChatMessageSchema = z.object({
  id: z.string().uuid(),
  participantId: z.string().uuid(),
  name: DisplayNameSchema,
  text: z.string().max(1000),
  createdAt: z.number().int(),
});

export const ChatHistoryResponseSchema = z.object({ messages: z.array(ChatMessageSchema), nextCursor: z.string().nullable() });

export const ServerEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("room:snapshot"), snapshot: RoomSnapshotSchema }),
  z.object({ type: z.literal("room:updated"), snapshot: RoomSnapshotSchema }),
  z.object({ type: z.literal("participant:joined"), participant: ParticipantSchema }),
  z.object({ type: z.literal("participant:left"), participantId: z.string().uuid() }),
  z.object({ type: z.literal("participant:updated"), participant: ParticipantSchema }),
  z.object({ type: z.literal("host:changed"), participantId: z.string().uuid().nullable() }),
  z.object({ type: z.literal("chat:message"), message: ChatMessageSchema }),
  z.object({ type: z.literal("chat:history"), messages: z.array(ChatMessageSchema) }),
  z.object({ type: z.literal("playback:changed"), playback: PlaybackSchema }),
  z.object({ type: z.literal("upload:progress"), uploadedThrough: z.number().nonnegative() }),
  z.object({ type: z.literal("voice:signal"), payload: z.record(z.string(), z.unknown()) }),
  z.object({ type: z.literal("error"), code: z.string(), message: z.string() }),
]);

export const ClientEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("room:resume") }),
  z.object({ type: z.literal("participant:leave") }),
  z.object({ type: z.literal("participant:mute"), muted: z.boolean() }),
  z.object({ type: z.literal("voice:listener") }),
  z.object({ type: z.literal("chat:send"), text: z.string().trim().min(1).max(1000) }),
  z.object({ type: z.literal("playback:play"), position: z.number().nonnegative() }),
  z.object({ type: z.literal("playback:pause"), position: z.number().nonnegative() }),
  z.object({ type: z.literal("playback:seek"), position: z.number().nonnegative() }),
  z.object({ type: z.literal("upload:progress"), uploadedThrough: z.number().nonnegative() }),
  z.object({ type: z.literal("voice:signal"), payload: z.record(z.string(), z.unknown()) }),
]);

export type Participant = z.infer<typeof ParticipantSchema>;
export type Playback = z.infer<typeof PlaybackSchema>;
export type VideoSummary = z.infer<typeof VideoSummarySchema>;
export type RoomSnapshot = z.infer<typeof RoomSnapshotSchema>;
export type ChatMessage = z.infer<typeof ChatMessageSchema>;
export type ServerEvent = z.infer<typeof ServerEventSchema>;
export type ClientEvent = z.infer<typeof ClientEventSchema>;
