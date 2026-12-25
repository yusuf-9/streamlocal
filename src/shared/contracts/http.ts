import { z } from "zod";
import {
  roomNameSchema,
  displayNameSchema,
  timestampSchema,
  uuidSchema,
} from "./domain";

export const ERROR_MESSAGES = {
  INVALID_INPUT: "Check the request and try again.",
  UNAUTHORIZED: "Your room session is unavailable.",
  CHALLENGE_FAILED: "The security check could not be verified.",
  FORBIDDEN: "You do not have permission to do this.",
  NOT_FOUND: "The requested resource was not found.",
  ROOM_UNAVAILABLE: "This room is unavailable.",
  ROOM_FULL: "This room is full.",
  NAME_TAKEN: "This display name is already in use.",
  CHAT_INVALID:
    "This message could not be sent. It must contain text within the length limit.",
  UNAVAILABLE: "This service is temporarily unavailable.",
} as const;

export type ErrorCode = keyof typeof ERROR_MESSAGES;

/**
 * Closed set of operation and cause details. Only the stable error code
 * drives recovery. Never trust a peer's free-form message for display.
 */
export const FAILURE_MESSAGES = {
  configuration: "The server could not initialize this service.",
  verification: "The server could not complete the security check. Try again.",
  verificationTimeout:
    "The security check timed out during verification. Try again.",
  verificationNetwork:
    "The server could not reach the security check service. Try again.",
  verificationResponse:
    "The security check service returned an invalid response. Try again.",
  verificationRejected:
    "The security check service could not process the request. Try again later.",
  verificationLimited: "The security check service is busy. Try again shortly.",
  challenge: "The browser could not complete the security check. Try again.",
  challengeCleanup:
    "The browser could not reset the security check. Reload the page.",
  admission: "The room could not confirm your entry. Try again.",
  create: "The server could not create the room. Try again.",
  session: "The room reserved your place but could not issue your session.",
  opening: "The browser could not finish opening the room.",
  invitation: "The server could not load the room name.",
  membership: "The server could not check your room membership.",
  socket: "The server could not open the room connection.",
  media: "The server could not check access to this media.",
  mediaSigning: "The media access link could not be created.",
  metrics: "Usage totals are temporarily unavailable.",
  bugReport: "The bug report could not be saved.",
  clientError: "The error report could not be saved.",
  request: "The browser could not complete the request. Try again.",
  network:
    "The request could not reach the server. Check your connection and try again.",
  response: "The server returned an unreadable response. Try again.",
  invalidResponse: "The server returned an unexpected response. Try again.",
  wrongRoom: "The server returned a session for a different room.",
  chat: "The room could not save your message. Try again.",
  leave: "The room could not confirm your departure.",
  terminate: "The room could not confirm that it was closed.",
  command: "The room could not complete the command.",
  playback: "The room could not update playback.",
  upload: "The room could not update the upload.",
  uploadSigning: "The room could not create upload links. Try again.",
} as const;
export const CHALLENGE_MESSAGES = {
  configuration: "The security check is not configured for this site.",
  clock:
    "Check your device clock and reload the page to restart the security check.",
  cleanup: FAILURE_MESSAGES.challengeCleanup,
  unavailable: "The security check could not be loaded. Try again.",
  rejected: "The security check failed. Try again.",
  expired: "The security check expired. Try again.",
  timeout: "The security check timed out. Try again.",
} as const;

export const EXPIRED_CHALLENGE_MESSAGE =
  "The security check expired or was already used. Try again.";
export type FailureReason = keyof typeof FAILURE_MESSAGES;
const failureSchema = z.enum(Object.values(FAILURE_MESSAGES));

/**
 * Accept only application-owned explanations associated with each code.
 * Other codes already have their own specific recovery instructions.
 */
export function safeFailureMessage(
  code: ErrorCode,
  message: unknown,
): string | undefined {
  if (code === "CHALLENGE_FAILED" && message === EXPIRED_CHALLENGE_MESSAGE)
    return EXPIRED_CHALLENGE_MESSAGE;
  if (code !== "UNAVAILABLE") return;
  return failureSchema.safeParse(message).data;
}
export type Result<T, E> = [T, null] | [null, E];
export const httpErrorSchema = z.strictObject({
  code: z.enum(Object.keys(ERROR_MESSAGES) as [ErrorCode, ...ErrorCode[]]),
  message: z.string().min(1),
});
export type HttpError = z.infer<typeof httpErrorSchema>;

export const ADMISSION_MAX_BYTES = 16_384;
export const admissionRequestSchema = z.strictObject({
  displayName: displayNameSchema,
  turnstileToken: z.string().min(1).max(2048),
});
export const invitationSchema = z.strictObject({ name: roomNameSchema });
export const createRequestSchema = admissionRequestSchema.extend(
  invitationSchema.shape,
);
export const jwtSchema = z.string().regex(/^[\w-]+\.[\w-]+\.[\w-]+$/);
export const admissionResponseSchema = z.strictObject({
  roomId: uuidSchema,
  participantId: uuidSchema,
  createdAt: timestampSchema,
  expiresAt: timestampSchema,
  token: jwtSchema,
  isHost: z.boolean(),
});
export const membershipResponseSchema = z.strictObject({
  roomId: uuidSchema,
  participantId: uuidSchema,
});
export const admissionMetadataSchema = admissionResponseSchema.omit({
  token: true,
});
export type MembershipResponse = z.infer<typeof membershipResponseSchema>;
export type AdmissionMetadata = z.infer<typeof admissionMetadataSchema>;
export type AdmissionResponse = z.infer<typeof admissionResponseSchema>;
export type AdmissionRequest =
  z.infer<typeof createRequestSchema> | z.infer<typeof admissionRequestSchema>;
