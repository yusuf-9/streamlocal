import CustomError from "../utility-types/error";

const MAX_JSON_BODY_BYTES = 16_384;

export async function retryPromiseIfFails<T>(
  operation: () => Promise<T>,
  retries = 2,
  delayMs = 500,
): Promise<T> {
  let attempt = 1;

  while (attempt <= retries) {
    try {
      return await operation();
    } catch (error) {
      attempt += 1;
      if (attempt > retries) {
        throw error instanceof Error
          ? error
          : new Error(`Failed to perform action after ${retries} attempts`);
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw new Error("Unreachable code");
}

export function jsonResponse(
  body: unknown,
  status = 200,
  cookie?: string,
): Response {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Content-Type": "application/json",
  });
  if (cookie) headers.append("Set-Cookie", cookie);
  return Response.json(body, { status, headers });
}

export async function readJsonBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) {
    throw new CustomError(
      400,
      "INVALID_JSON",
      "Request body must be valid JSON.",
    );
  }

  const chunks: Uint8Array[] = [];
  let sizeBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      sizeBytes += value.byteLength;
      if (sizeBytes > MAX_JSON_BODY_BYTES) {
        await reader.cancel();
        throw new CustomError(
          413,
          "REQUEST_TOO_LARGE",
          "Request body exceeds the size limit.",
        );
      }

      chunks.push(value);
    }

    const bytes = new Uint8Array(sizeBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch (error) {
    if (error instanceof CustomError) throw error;
    throw new CustomError(
      400,
      "INVALID_JSON",
      "Request body must be valid JSON.",
    );
  }
}
