import { z } from "zod";

const numberValue = (schema: z.ZodNumber, fallback: number) =>
  z.preprocess(
    (input) =>
      typeof input === "string" && input.trim() !== "" ? Number(input) : input,
    schema.default(fallback),
  );
const positive = (fallback: number) =>
  numberValue(z.number().int().positive(), fallback);
const nonnegative = (fallback: number) =>
  numberValue(z.number().int().nonnegative(), fallback);

const settingsSchema = z
  .object({
    APP_ENV: z.enum(["development", "production"]).default("development"),
    ROOM_MAX_PARTICIPANTS: positive(20),
    ROOM_TTL_SECONDS: positive(86_400),
    PARTICIPANT_RECONNECT_GRACE_SECONDS: positive(120),
    CHAT_MAX_MESSAGE_LENGTH: positive(2_000),
    WS_REQUEST_TIMEOUT_MS: positive(15_000),
    VIDEO_MAX_FILE_SIZE_BYTES: positive(2_000_000_000),
    VIDEO_INITIAL_BUFFER_SECONDS: positive(60),
    VIDEO_SEGMENT_DURATION_SECONDS: positive(6),
    VIDEO_UPLOAD_CONCURRENCY: positive(4),
    VIDEO_UPLOAD_MAX_RETRIES: nonnegative(3),
    PLAYBACK_REPORT_INTERVAL_SECONDS: positive(5),
    VOICE_TURN_CREDENTIAL_TTL_SECONDS: numberValue(
      z.number().int().min(1).max(172_800),
      86_400,
    ),
    VOICE_MAX_RECOVERY_ATTEMPTS: nonnegative(3),
    VOICE_RECOVERY_INTERVAL_MS: positive(2_000),
    VOICE_ACTIVITY_SAMPLE_INTERVAL_MS: positive(100),
    VOICE_ACTIVITY_HOLD_DURATION_MS: nonnegative(300),
    VOICE_ACTIVITY_RMS_THRESHOLD: numberValue(z.number().min(0).max(1), 0.02),
    R2_UPLOAD_URL_TTL_SECONDS: numberValue(
      z.number().int().min(1).max(604_800),
      300,
    ),
    R2_MEDIA_URL_TTL_SECONDS: numberValue(
      z.number().int().min(1).max(604_800),
      90,
    ),
    TURNSTILE_SITE_KEY: z.string().trim().min(1).optional(),
  })
  .refine(
    (value) =>
      value.PARTICIPANT_RECONNECT_GRACE_SECONDS <= value.ROOM_TTL_SECONDS,
  );

export type Settings = ReturnType<typeof parseSettings>;

/**
 * Validates deployment settings with the defaults shared by Worker and build.
 */
export function parseSettings(input: unknown) {
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) throw new Error("Invalid deployment settings.");
  const v = parsed.data;
  return {
    environment: v.APP_ENV,
    maxParticipants: v.ROOM_MAX_PARTICIPANTS,
    roomTtlSeconds: v.ROOM_TTL_SECONDS,
    reconnectGraceSeconds: v.PARTICIPANT_RECONNECT_GRACE_SECONDS,
    chatMaxLength: v.CHAT_MAX_MESSAGE_LENGTH,
    requestTimeoutMs: v.WS_REQUEST_TIMEOUT_MS,
    maxUploadBytes: v.VIDEO_MAX_FILE_SIZE_BYTES,
    initialBufferSeconds: v.VIDEO_INITIAL_BUFFER_SECONDS,
    segmentDurationSeconds: v.VIDEO_SEGMENT_DURATION_SECONDS,
    uploadConcurrency: v.VIDEO_UPLOAD_CONCURRENCY,
    uploadMaxRetries: v.VIDEO_UPLOAD_MAX_RETRIES,
    playbackReportIntervalSeconds: v.PLAYBACK_REPORT_INTERVAL_SECONDS,
    turnTtlSeconds: v.VOICE_TURN_CREDENTIAL_TTL_SECONDS,
    maxVoiceRecoveryAttempts: v.VOICE_MAX_RECOVERY_ATTEMPTS,
    voiceRecoveryIntervalMs: v.VOICE_RECOVERY_INTERVAL_MS,
    activitySampleIntervalMs: v.VOICE_ACTIVITY_SAMPLE_INTERVAL_MS,
    activityHoldDurationMs: v.VOICE_ACTIVITY_HOLD_DURATION_MS,
    activityRmsThreshold: v.VOICE_ACTIVITY_RMS_THRESHOLD,
    signedUploadUrlTtlSeconds: v.R2_UPLOAD_URL_TTL_SECONDS,
    signedMediaUrlTtlSeconds: v.R2_MEDIA_URL_TTL_SECONDS,
    turnstileSiteKey: v.TURNSTILE_SITE_KEY ?? null,
  } as const;
}

export type PublicSettings = ReturnType<typeof publicSettings>;

/**
 * Projects the allowlisted deployment settings into the browser bundle.
 */
export function publicSettings(settings: Settings) {
  return {
    turnstileSiteKey: settings.turnstileSiteKey,
    maxParticipants: settings.maxParticipants,
    roomTtlSeconds: settings.roomTtlSeconds,
    reconnectGraceSeconds: settings.reconnectGraceSeconds,
    chatMaxLength: settings.chatMaxLength,
    requestTimeoutMs: settings.requestTimeoutMs,
    maxUploadBytes: settings.maxUploadBytes,
    initialBufferSeconds: settings.initialBufferSeconds,
    segmentDurationSeconds: settings.segmentDurationSeconds,
    uploadConcurrency: settings.uploadConcurrency,
    uploadMaxRetries: settings.uploadMaxRetries,
    playbackReportIntervalSeconds: settings.playbackReportIntervalSeconds,
    maxVoiceRecoveryAttempts: settings.maxVoiceRecoveryAttempts,
    voiceRecoveryIntervalMs: settings.voiceRecoveryIntervalMs,
    activitySampleIntervalMs: settings.activitySampleIntervalMs,
    activityHoldDurationMs: settings.activityHoldDurationMs,
    activityRmsThreshold: settings.activityRmsThreshold,
  } as const;
}

/**
 * Rejects a Worker configuration whose public values differ from the compiled settings.
 */
export function assertSettingsAgreement(
  settings: Settings,
  compiled: PublicSettings,
): void {
  const projected = publicSettings(settings);
  for (const key of Object.keys(projected) as (keyof PublicSettings)[]) {
    if (projected[key] !== compiled[key])
      throw new Error("Public deployment settings disagree with the build.");
  }
}
