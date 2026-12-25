import {
  ADMISSION_MAX_BYTES,
  createRequestSchema,
  admissionRequestSchema,
  type AdmissionRequest,
  type AdmissionResponse,
  type ErrorCode,
  type Result,
} from "../../../src/shared/contracts/http";

import { attempt, ServiceFailure } from "./errors";
import {
  ExpiredChallengeError,
  TurnstileUpstreamError,
} from "../../services/turnstile";
import type { ServerDependencies } from "./dependencies";

type BodyStatus = 400 | 413;

/**
 * Reads the bounded admission body before parsing UTF-8 and JSON.
 *
 * Overflow cancels the reader immediately. Callers receive a safe status
 * without the input or parser diagnostics.
 */
export async function readAdmission(
  request: Request,
  creating = false,
): Promise<Result<AdmissionRequest, BodyStatus>> {
  return readBoundedJson(
    request,
    ADMISSION_MAX_BYTES,
    creating ? createRequestSchema : admissionRequestSchema,
    "Admission",
  );
}

/**
 * Share streaming byte limits across JSON endpoints, including chunked bodies.
 */
export async function readBoundedJson<T>(
  request: Request,
  limit: number,
  schema: import("zod").ZodType<T>,
  label: "Admission" | "Client error" | "Bug report",
): Promise<Result<T, BodyStatus>> {
  const reader = request.body?.getReader();
  if (!reader) return [null, 400];
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        try {
          await reader.cancel();
        } catch (error: unknown) {
          // Overflow is final. Still release the lock below, even if the
          // upstream stream refuses cancellation.
          console.warn(
            error instanceof Error
              ? label + " body cancellation failed."
              : "Unexpected " +
                  label.toLowerCase() +
                  " body cancellation failure.",
          );
        }
        return [null, 413];
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    const parsed = schema.safeParse(JSON.parse(decoder.decode(bytes)));
    return parsed.success ? [parsed.data, null] : [null, 400];
  } catch {
    return [null, 400];
  } finally {
    reader.releaseLock();
  }
}

/**
 * Verifies one admission challenge and issues a token only for a committed,
 * unexpired reservation. Never retries a possibly committed admission.
 */
export async function admitParticipant(
  {
    turnstile,
    rooms,
    randomId,
    clock,
    sessions,
  }: Pick<
    ServerDependencies,
    "turnstile" | "rooms" | "randomId" | "clock" | "sessions"
  >,
  input: AdmissionRequest,
  roomId?: string,
): Promise<Result<AdmissionResponse, ErrorCode>> {
  try {
    if (!(await turnstile.verify(input.turnstileToken)))
      return [null, "CHALLENGE_FAILED"];
  } catch (cause: unknown) {
    if (cause instanceof ExpiredChallengeError) throw cause;
    throw new ServiceFailure(
      cause instanceof TurnstileUpstreamError ? cause.reason : "verification",
      cause,
    );
  }
  const name = "name" in input ? input.name : undefined;
  if (roomId === undefined && !name) return [null, "INVALID_INPUT"];
  const participantId = randomId();
  const [admission, error] =
    roomId === undefined
      ? await attempt("create", () =>
          rooms.create(randomId(), participantId, input.displayName, name!),
        )
      : await attempt("admission", () =>
          rooms.join(roomId, participantId, input.displayName),
        );
  if (!admission) return [null, error];
  if (admission.expiresAt <= clock()) return [null, "ROOM_UNAVAILABLE"];
  const token = await attempt("session", () =>
    sessions.issue(admission, admission.expiresAt),
  );
  if (admission.expiresAt <= clock()) return [null, "ROOM_UNAVAILABLE"];
  return [{ ...admission, token }, null];
}
