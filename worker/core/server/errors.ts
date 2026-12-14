import {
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

export function errorResponse(code: ErrorCode, status = codes[code]): Response {
  return Response.json(errorPayload(code), {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}
