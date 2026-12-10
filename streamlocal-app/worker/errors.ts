export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function errorResponse(error: unknown): Response {
  if (error instanceof HttpError) {
    return Response.json(
      { version: 1, error: { code: error.code, message: error.message } },
      {
        status: error.status,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
  console.error("Unhandled request error", error);
  return Response.json(
    {
      version: 1,
      error: { code: "INTERNAL", message: "An unexpected error occurred." },
    },
    {
      status: 500,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
