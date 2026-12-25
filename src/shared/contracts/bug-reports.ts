import { z } from "zod";
import { countCodePoints, isWellFormedText } from "../chat/body";
import { clientErrorSchema } from "./client-errors";

export const BUG_REPORTS_PATH = "/api/bug-reports";
export const BUG_DESCRIPTION_LIMIT = 2000;

// This is a guard against accidental pastes. Never attach arbitrary diagnostic
// data to the description or treat free text as safe for operational logging.
const sensitivePatterns = [
  /(?:\b|_)(?:authorization|cookie|password|passwd|(?:access|refresh|session|turnstile|oauth|id)?[_-]?token|jwt|sig(?:nature)?|credential)["']?\s*[:=]/i,
  /(?:\b|_)(?:(?:client[_-]?)?secret|(?:api|access|secret|private)[_-]?key(?:[_-]?id)?)["']?\s*[:=]/i,
  /\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]{3,}/i,
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+/,
  /https?:\/\/[^\s/@]+:[^\s/@]*@/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,})\b/,
  /\bxox[a-z]-[A-Za-z0-9-]{10,}\b/,
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}\b/,
  /\bAIza[0-9A-Za-z_-]{20,}\b/,
  /\bya29\.[0-9A-Za-z_-]{10,}\b/,
  /\b(?:x-amz-signature|x-amz-credential|x-amz-security-token|x-goog-signature|x-goog-credential)\s*[:=]/i,
];

/**
 * Only the description accepts free text. All diagnostic fields are drawn
 * from the existing error contract and convey no authenticated identity.
 */
export const bugReportSchema = z.strictObject({
  id: z.uuidv4(),
  errorId: z.uuidv4().optional(),
  roomId: z.uuidv4().optional(),
  description: z
    .string()
    .trim()
    .min(1)
    .refine(isWellFormedText)
    .refine((text) => countCodePoints(text) <= BUG_DESCRIPTION_LIMIT)
    .refine((text) => !sensitivePatterns.some((pattern) => pattern.test(text))),
  browser: clientErrorSchema.shape.browser,
  platform: clientErrorSchema.shape.platform,
});

export type BugReport = z.infer<typeof bugReportSchema>;
export type BugDraft = Pick<BugReport, "id" | "description" | "errorId">;
