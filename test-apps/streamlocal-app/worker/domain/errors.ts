export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function errorResponse(error: unknown): Response {
  const httpError = error instanceof HttpError
    ? error
    : new HttpError(500, "INTERNAL_ERROR", "Something went wrong. Please try again.", true);
  if (!(error instanceof HttpError)) console.error("Unhandled request error", error);
  return Response.json({ error: { code: httpError.code, message: httpError.message, retryable: httpError.retryable } }, {
    status: httpError.status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function readJson<T>(request: Request, schema: { safeParse(value: unknown): { success: boolean; data?: T } }): Promise<T> {
  let body: unknown;
  try { body = await request.json(); } catch {
    throw new HttpError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  const result = schema.safeParse(body);
  if (!result.success || result.data === undefined) throw new HttpError(400, "INVALID_BODY", "Request body is invalid.");
  return result.data;
}
