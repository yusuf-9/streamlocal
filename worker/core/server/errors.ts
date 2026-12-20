import {
  FAILURE_MESSAGES,
  EXPIRED_CHALLENGE_MESSAGE,
  type FailureReason,
  ERROR_MESSAGES,
  type ErrorCode,
} from "../../../src/shared/contracts/http";

const codes: Record<ErrorCode, number> = {
  INVALID_INPUT: 400,
  UNAUTHORIZED: 401,
  CHALLENGE_FAILED: 403,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  ROOM_UNAVAILABLE: 404,
  ROOM_FULL: 409,
  NAME_TAKEN: 409,
  CHAT_INVALID: 400,
  UNAVAILABLE: 503,
};

export function errorPayload(code: ErrorCode): {
  code: ErrorCode;
  message: string;
} {
  return { code, message: ERROR_MESSAGES[code] };
}

export function errorResponse(
  code: ErrorCode,
  status = codes[code],
  message?:
    (typeof FAILURE_MESSAGES)[FailureReason] | typeof EXPIRED_CHALLENGE_MESSAGE,
): Response {
  return Response.json(message ? { code, message } : errorPayload(code), {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/**
 * Keep the original exception inside the Worker while carrying a bounded
 * explanation across asynchronous service boundaries.
 */
export class ServiceFailure extends Error {
  constructor(
    readonly reason: FailureReason,
    cause: unknown,
  ) {
    super(FAILURE_MESSAGES[reason], { cause });
  }
}

/**
 * Translate both synchronous exceptions and rejected promises at the
 * operation that failed, preserving causes for internal handling.
 */
export async function attempt<T>(
  reason: FailureReason,
  operation: () => Promise<T>,
): Promise<T> {
  try {
    return await operation();
  } catch (cause: unknown) {
    throw new ServiceFailure(reason, cause);
  }
}

/**
 * Return a closed explanation without serializing exception properties.
 */
export function unavailable(reason: FailureReason): Response {
  return errorResponse("UNAVAILABLE", undefined, FAILURE_MESSAGES[reason]);
}
