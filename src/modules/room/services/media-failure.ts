import {
  httpErrorSchema,
  safeFailureMessage,
  FAILURE_MESSAGES,
} from "@/shared/contracts/http";
/**
 * A message authored by the application for a specific media operation.
 * Never construct this from provider text, a filename or a caught message.
 */
export class MediaFailure extends Error {
  constructor(
    readonly explanation: string,
    options?: ErrorOptions,
  ) {
    super(explanation, options);
  }
}

/**
 * Keep the browser error name available for filtering after mediaStep
 * replaces private details with an application-owned explanation. A
 * user-facing media failure without a browser exception is expected input
 * and has no automatic diagnostic to report.
 */
export function mediaDiagnostic(error: unknown): unknown {
  if (error instanceof MediaFailure) {
    if (error.cause instanceof DOMException) return { name: error.cause.name };
    return undefined;
  }
  return error;
}

/**
 * Describe a browser failure without revealing the private resource in
 * its message. Unknown values retain the operation-specific fallback.
 */
export function mediaFailure(error: unknown, fallback: string): string {
  if (error instanceof MediaFailure) return error.explanation;
  if (error instanceof DOMException) {
    switch (error.name) {
      case "NotSupportedError":
        return "This browser does not support the selected media format.";
      case "NotReadableError":
        return "The browser could not read the selected media.";
      case "NotFoundError":
        return "The requested media was not found.";
      case "TimeoutError":
        return "The media request timed out. Try again.";
      case "NetworkError":
        return "The media request failed because of a network error.";
      case "QuotaExceededError":
        return "The browser ran out of space while processing media.";
      case "SecurityError":
      case "NotAllowedError":
        return "The browser denied access to this media.";
    }
  }
  return fallback;
}

/**
 * Identify the resource and transport result without including its URL.
 */
export function hlsFailure(
  details: string,
  status?: number,
  mediaError = false,
): string {
  const resource =
    details.startsWith("manifest") || details.startsWith("level")
      ? "playlist"
      : details.startsWith("frag")
        ? "segment"
        : null;
  if (details === "manifestIncompatibleCodecsError")
    return "This browser does not support the codecs in the video playlist.";
  if (details === "bufferFullError")
    return "The browser ran out of video buffer space.";
  if (details === "bufferStalledError")
    return "Playback stalled while waiting for more video.";
  if (resource) {
    if (details.endsWith("TimeOut"))
      return `The video ${resource} request timed out. Retry playback.`;
    if (details.includes("Parsing"))
      return `The video ${resource} could not be read. Retry playback.`;
    if (details.endsWith("LoadError"))
      return `The video ${resource} could not load${status && Number.isInteger(status) && status >= 400 && status <= 599 ? " (HTTP " + status + ")" : ""}. Retry playback.`;
  }
  return mediaError
    ? "This browser could not decode the video or audio."
    : "Video could not load. Check your connection and retry.";
}

/**
 * Preserve intentional cancellation and known media errors. Identify the
 * failed step when an adapter rejects with a private or unknown value.
 */
export async function mediaStep<T>(
  operation: () => Promise<T>,
  fallback: string,
  signal?: AbortSignal,
): Promise<T> {
  try {
    return await operation();
  } catch (cause: unknown) {
    if (signal?.aborted || cause instanceof MediaFailure) throw cause;
    throw new MediaFailure(mediaFailure(cause, fallback), { cause });
  }
}

/**
 * HLS returns text for playlists and bytes for fragments. Only a bounded,
 * validated Worker error may add context to the HTTP status.
 */
export function mediaResponseDetail(body: unknown): string | undefined {
  if (body instanceof ArrayBuffer && body.byteLength <= 2048)
    body = new TextDecoder().decode(body);
  if (typeof body !== "string" || body.length > 2048) return;
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch (error: unknown) {
    if (error instanceof SyntaxError) return;
    throw error;
  }
  const parsed = httpErrorSchema.safeParse(data);
  if (!parsed.success) return;
  const detail = safeFailureMessage(parsed.data.code, parsed.data.message);
  if (
    detail === FAILURE_MESSAGES.media ||
    detail === FAILURE_MESSAGES.mediaSigning
  )
    return detail;
}
