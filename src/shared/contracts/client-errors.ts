import { z } from "zod";
import {
  ERROR_MESSAGES,
  CHALLENGE_MESSAGES,
  EXPIRED_CHALLENGE_MESSAGE,
  FAILURE_MESSAGES,
  httpErrorSchema,
} from "./http";
import { VOICE_FAILURE_MESSAGES } from "./voice";

export const CLIENT_ERRORS_PATH = "/api/client-errors";
const status = z.int().min(0).max(599);
const name = z.enum([
  "Error",
  "TypeError",
  "SyntaxError",
  "RangeError",
  "ReferenceError",
  "DOMException",
  "NotAllowedError",
  "NotFoundError",
  "NotReadableError",
  "OverconstrainedError",
  "SecurityError",
  "NetworkError",
  "TimeoutError",
  "AbortError",
  "InvalidStateError",
  "NotSupportedError",
  "OperationError",
  "EncodingError",
  "RTCError",
]);

/**
 * Preserve original diagnostic fields only when their values belong to a
 * closed vocabulary. Never accept free-form provider messages or URLs.
 */
export const rawErrorSchema = z.strictObject({
  name: name.optional(),
  message: z
    .enum([
      ...Object.values(ERROR_MESSAGES),
      ...Object.values(CHALLENGE_MESSAGES),
      EXPIRED_CHALLENGE_MESSAGE,
      ...Object.values(FAILURE_MESSAGES),
      ...Object.values(VOICE_FAILURE_MESSAGES),
    ])
    .optional(),
  code: z
    .union([httpErrorSchema.shape.code, z.int().min(0).max(4999)])
    .optional(),
  status: status.optional(),
  type: z
    .enum([
      "networkError",
      "mediaError",
      "keySystemError",
      "muxError",
      "otherError",
    ])
    .optional(),
  details: z
    .enum([
      "keySystemNoKeys",
      "keySystemNoAccess",
      "keySystemNoSession",
      "keySystemNoConfiguredLicense",
      "keySystemLicenseRequestFailed",
      "keySystemServerCertificateRequestFailed",
      "keySystemServerCertificateUpdateFailed",
      "keySystemSessionUpdateFailed",
      "keySystemStatusOutputRestricted",
      "keySystemStatusInternalError",
      "manifestLoadError",
      "manifestLoadTimeOut",
      "manifestParsingError",
      "manifestIncompatibleCodecsError",
      "levelEmptyError",
      "levelLoadError",
      "levelLoadTimeOut",
      "levelParsingError",
      "levelSwitchError",
      "audioTrackLoadError",
      "audioTrackLoadTimeOut",
      "subtitleTrackLoadError",
      "subtitleTrackLoadTimeOut",
      "fragLoadError",
      "fragLoadTimeOut",
      "fragDecryptError",
      "fragParsingError",
      "fragGap",
      "remuxAllocError",
      "keyLoadError",
      "keyLoadTimeOut",
      "bufferAddCodecError",
      "bufferIncompatibleCodecsError",
      "bufferAppendError",
      "bufferAppendingError",
      "bufferStalledError",
      "bufferFullError",
      "bufferSeekOverHole",
      "bufferNudgeOnStall",
      "internalException",
      "aborted",
      "unknown",
    ])
    .optional(),
  fatal: z.boolean().optional(),
  errorDetail: z
    .enum([
      "data-channel-failure",
      "dtls-failure",
      "fingerprint-failure",
      "hardware-encoder-error",
      "hardware-encoder-not-available",
      "sctp-failure",
      "sdp-syntax-error",
    ])
    .optional(),
  sdpLineNumber: z.int().min(0).max(65535).optional(),
  mediaSource: z.boolean().optional(),
  managedMediaSource: z.boolean().optional(),
  nativeHls: z.boolean().optional(),
  response: z.strictObject({ code: status }).optional(),
  error: z.strictObject({ name }).optional(),
  frag: z
    .strictObject({
      sn: z.union([z.int().min(0).max(8192), z.literal("initSegment")]),
    })
    .optional(),
});

export const clientErrorSchema = z.strictObject({
  id: z.uuidv4(),
  roomId: z.uuidv4().optional(),
  operation: z.enum([
    "create",
    "join",
    "membership",
    "api",
    "challenge",
    "hls",
    "unsupported",
    "play",
    "buffer",
    "subtitles",
    "voice",
    "microphone",
    "subscription",
    "audio",
    "upload",
    "socket",
    "react",
    "runtime",
    "rejection",
    "chat",
    "inspection",
    "discard",
  ]),
  platform: z.enum(["iOS", "Android", "other"]),
  browser: z.enum(["Safari", "Firefox", "Chrome", "Edge", "other"]),
  httpStatus: status.optional(),
  rawError: rawErrorSchema,
});
export type ClientError = z.infer<typeof clientErrorSchema>;

/**
 * Apply the same policy before allocating a reference and at ingestion for
 * older clients. Feature services decide when automatic recovery is exhausted.
 * Membership checks yield to socket recovery, which owns the terminal report.
 */
export function isActionableFailure(
  operation: ClientError["operation"],
  error: ClientError["rawError"],
): boolean {
  if (
    error.name === "AbortError" ||
    error.name === "NotAllowedError" ||
    error.name === "SecurityError"
  )
    return false;
  if (
    operation === "microphone" &&
    (error.name === "NotFoundError" || error.name === "NotReadableError")
  )
    return false;
  if (operation === "socket" && error.code === 1008) return false;
  switch (operation) {
    case "unsupported":
    case "membership":
      return false;
    case "hls":
      return error.fatal !== false;
    case "react":
    case "runtime":
    case "rejection":
      return true;
    case "inspection":
    case "upload":
      if (error.name === "NotSupportedError") return false;
      break;
  }
  return typeof error.code !== "string" || error.code === "UNAVAILABLE";
}
