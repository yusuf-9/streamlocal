import { z } from "zod";
import { displayNameSchema, timestampSchema, uuidSchema } from "./domain";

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
export type AdmissionRequest = z.infer<typeof admissionRequestSchema>;
