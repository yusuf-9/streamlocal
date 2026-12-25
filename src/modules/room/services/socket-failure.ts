import { reportError, withReference } from "@/common/services/error-reporting";
import {
  ERROR_MESSAGES,
  FAILURE_MESSAGES,
  safeFailureMessage,
  type ErrorCode,
} from "@/shared/contracts/http";
import { VOICE_FAILURE_MESSAGES } from "@/shared/contracts/voice";

const details = new WeakMap<
  object,
  { message: string; reason?: keyof typeof local }
>();
const local = {
  disconnected:
    "The room is not connected. Wait for reconnection and try again.",
  busy: "Too many room requests are pending. Try again shortly.",
  duplicate: "Another request already uses this request ID. Try again.",
  timeout: "The room request timed out before confirmation.",
  send: "The browser could not send the room request.",
} as const;

/**
 * Retain only approved explanations from socket frames. Free text from a
 * remote endpoint must never become UI text or diagnostic data.
 */
export function socketExplanation(
  code: ErrorCode,
  message: string,
): string | undefined {
  if (
    code === "UNAVAILABLE" &&
    Object.values(VOICE_FAILURE_MESSAGES).some((value) => value === message)
  )
    return message;
  return safeFailureMessage(code, message);
}

/**
 * Keep the explanation tied to this exact result even when replies arrive
 * out of order. Consumers still branch on the original stable code.
 */
export function socketFailure(
  code: ErrorCode,
  detail?: string,
): [null, ErrorCode] {
  const result: [null, ErrorCode] = [null, code];
  if (detail) details.set(result, { message: detail });
  return result;
}

/**
 * Distinguish a closed connection from local send and deadline failures.
 */
export function localFailure(reason: keyof typeof local): [null, ErrorCode] {
  const result = socketFailure("UNAVAILABLE");
  details.set(result, { message: local[reason], reason });
  return result;
}

/**
 * Read the optional detail without making it part of the wire format.
 */
export function socketDetail(result: object): string | undefined {
  return details.get(result)?.message;
}

/**
 * Keep the failed operation visible when a socket reply lacks an approved
 * explanation, including replies from older Workers.
 */
export function roomFailureMessage(
  code: ErrorCode,
  detail: string | undefined,
  operation: "playback" | "upload" | "chat" | "command" | "leave" | "terminate",
): string {
  return (
    detail ??
    (code === "UNAVAILABLE"
      ? FAILURE_MESSAGES[operation]
      : ERROR_MESSAGES[code])
  );
}

/**
 * Attach one reference to a failed host or lifecycle command. Socket
 * recovery handles disconnects separately, and queue limits stay local.
 */
export function commandFailureMessage(
  result: [null, ErrorCode],
  operation: "playback" | "leave" | "terminate",
): string {
  const code = result[1];
  const detail = details.get(result);
  const message = roomFailureMessage(code, detail?.message, operation);
  const reason = detail?.reason;
  if (
    code !== "UNAVAILABLE" ||
    (reason && reason !== "timeout" && reason !== "send")
  )
    return message;
  return withReference(
    message,
    reportError("socket", {
      code,
      ...(reason === "timeout" && { name: "TimeoutError" }),
      message: reason ? FAILURE_MESSAGES[operation] : message,
    }),
  );
}
