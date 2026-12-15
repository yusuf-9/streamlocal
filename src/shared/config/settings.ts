import { z } from "zod";

const numberValue = (schema: z.ZodNumber) =>
  z.preprocess(
    (input) =>
      typeof input === "string" && input.trim() !== "" ? Number(input) : input,
    schema,
  );
const positive = numberValue(z.number().int().positive());
const nonnegative = numberValue(z.number().int().nonnegative());

const settingsSchema = z
  .object({
    APP_ENV: z.enum(["development", "production"]),
    ROOM_MAX_PARTICIPANTS: positive,
    ROOM_TTL_SECONDS: positive,
    PARTICIPANT_RECONNECT_GRACE_SECONDS: positive,
    CHAT_MAX_MESSAGE_LENGTH: positive,
    WS_REQUEST_TIMEOUT_MS: positive,
    VIDEO_MAX_FILE_SIZE_BYTES: positive,
    VIDEO_INITIAL_BUFFER_SECONDS: positive,
    VIDEO_SEGMENT_DURATION_SECONDS: positive,
    VIDEO_UPLOAD_CONCURRENCY: positive,
    VIDEO_UPLOAD_MAX_RETRIES: nonnegative,
    PLAYBACK_REPORT_INTERVAL_SECONDS: positive,
    VOICE_TURN_CREDENTIAL_TTL_SECONDS: numberValue(
      z.number().int().min(1).max(172_800),
    ),
    VOICE_MAX_RECOVERY_ATTEMPTS: nonnegative,
    VOICE_RECOVERY_INTERVAL_MS: positive,
    VOICE_ACTIVITY_SAMPLE_INTERVAL_MS: positive,
    VOICE_ACTIVITY_HOLD_DURATION_MS: nonnegative,
    VOICE_ACTIVITY_RMS_THRESHOLD: numberValue(z.number().min(0).max(1)),
    R2_UPLOAD_URL_TTL_SECONDS: numberValue(
      z.number().int().min(1).max(604_800),
    ),
    R2_MEDIA_URL_TTL_SECONDS: numberValue(z.number().int().min(1).max(604_800)),
    TURNSTILE_SITE_KEY: z.string().trim().min(1).optional(),
  })
  .refine(
    (value) =>
      value.PARTICIPANT_RECONNECT_GRACE_SECONDS <= value.ROOM_TTL_SECONDS,
  );

export type Settings = ReturnType<typeof parseSettings>;

/**
 * Validates deployment settings supplied through the Wrangler configuration.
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
