import { failureMessages, failureReferences } from "./fetch";
import { reportError } from "./error-reporting";
import type { RoomsApi } from "@/common/api/rooms";
import type { RoomIdentity } from "@/common/services/identity";
import { AdmissionChallengeError } from "@/common/services/turnstile";
import { displayNameSchema } from "@/shared/contracts/domain";
import {
  ERROR_MESSAGES,
  FAILURE_MESSAGES,
  type FailureReason,
  type AdmissionResponse,
  type ErrorCode,
} from "@/shared/contracts/http";

const ADMISSION_TIMEOUT_MS = 15_000;

/**
 * Reports unexpected admission failures without including a provider's
 * message or mutable error name in diagnostics.
 */
export function reportAdmissionFailure(
  error: unknown,
  reason: FailureReason = "opening",
): string {
  if (error instanceof Error) console.warn("Admission failed.", "Error");
  else console.error("Admission failed with an unexpected value.");
  return FAILURE_MESSAGES[reason];
}

const DEFINITIVE_REJECTION = new Set<ErrorCode>([
  "FORBIDDEN",
  "UNAUTHORIZED",
  "INVALID_INPUT",
]);

interface AdmissionPorts {
  roomsApi: Pick<RoomsApi, "create" | "join" | "verifyMembership">;
  turnstile: {
    challenge: (
      container: HTMLElement,
      siteKey: string,
      signal: AbortSignal,
    ) => Promise<string>;
  };
  identity: RoomIdentity;
  timeoutSignal?: (timeoutMs: number) => AbortSignal;
}

interface AdmitInput {
  roomId?: string;
  name?: string;
  displayName: unknown;
  siteKey: string;
  container: HTMLElement;
}

/**
 * Outcome of one create or join attempt. React maps these onto pending,
 * inline error, admitted and unavailable presentation.
 */
export type AdmissionAttemptResult =
  | { kind: "admitted"; admission: AdmissionResponse }
  | { kind: "unavailable" }
  | { kind: "failed"; message: string; reference?: string }
  | { kind: "timed-out"; reference?: string }
  | { kind: "cancelled" }
  | { kind: "busy" };

/**
 * Outcome of stored-session membership revalidation. Cancelled results must
 * not change checking, join or admitted presentation.
 */
export type RevalidationResult =
  | { kind: "none" }
  | { kind: "admitted"; admission: Readonly<AdmissionResponse> }
  | { kind: "rejected" }
  | { kind: "unavailable" }
  | { kind: "cancelled" };

/**
 * Owns create/join admission attempts and stored-session membership
 * revalidation. Turnstile widget containers, form state and checking/join
 * presentation stay at the React boundary. Cancellation aborts the active
 * challenge or membership request so a stale response cannot claim identity.
 */
export class AdmissionService {
  private attempt: AbortController | null = null;
  private revalidation: AbortController | null = null;

  constructor(private readonly ports: AdmissionPorts) {}

  private requestDeadline(): AbortSignal {
    return this.ports.timeoutSignal
      ? this.ports.timeoutSignal(ADMISSION_TIMEOUT_MS)
      : AbortSignal.timeout(ADMISSION_TIMEOUT_MS);
  }

  /**
   * Returns the stored admission for a room, or null when this tab has none.
   */
  storedAdmission(roomId: string): Readonly<AdmissionResponse> | null {
    return this.ports.identity.read(roomId);
  }

  /**
   * Runs one challenge-then-admit attempt. A second call while an attempt is
   * active returns busy. The 15-second deadline starts after the challenge
   * succeeds. Timeout leaves the outcome unconfirmed and is never retried.
   */
  async admit(input: AdmitInput): Promise<AdmissionAttemptResult> {
    const name = displayNameSchema.safeParse(input.displayName);
    if (!name.success)
      return {
        kind: "failed",
        message: "Enter a display name with 1 to 30 characters.",
      };
    if (this.attempt) return { kind: "busy" };

    const controller = new AbortController();
    this.attempt = controller;
    const fallback = input.roomId ? "admission" : "create";
    let deadline: AbortSignal | undefined;
    try {
      const turnstileToken = await this.ports.turnstile.challenge(
        input.container,
        input.siteKey,
        controller.signal,
      );
      // The widget may finish in the same turn that the form is removed.
      if (controller.signal.aborted) return { kind: "cancelled" };
      const payload = { displayName: name.data, turnstileToken };
      deadline = this.requestDeadline();
      const signal = AbortSignal.any([controller.signal, deadline]);
      const result =
        input.roomId === undefined
          ? await this.ports.roomsApi.create(
              { ...payload, name: input.name },
              signal,
            )
          : await this.ports.roomsApi.join(input.roomId, payload, signal);
      if (controller.signal.aborted) return { kind: "cancelled" };
      if (deadline.aborted)
        return {
          kind: "timed-out",
          reference:
            failureReferences.get(result) ??
            reportError("api", deadline.reason),
        };
      const [admission, failure] = result;
      if (admission) return { kind: "admitted", admission };
      if (failure === "ROOM_UNAVAILABLE" && input.roomId !== undefined)
        return { kind: "unavailable" };
      return {
        kind: "failed",
        reference: failureReferences.get(result),
        message:
          failureMessages.get(result) ??
          (failure && failure !== "UNAVAILABLE"
            ? ERROR_MESSAGES[failure]
            : FAILURE_MESSAGES[fallback]),
      };
    } catch (error: unknown) {
      if (controller.signal.aborted) return { kind: "cancelled" };
      if (deadline?.aborted)
        return {
          kind: "timed-out",
          reference: reportError("api", deadline.reason),
        };
      if (
        error instanceof AdmissionChallengeError &&
        (error.kind === "expired" ||
          error.kind === "rejected" ||
          error.kind === "clock")
      )
        return { kind: "failed", message: error.message };
      const reference = reportError(
        deadline ? (input.roomId ? "join" : "create") : "challenge",
        error,
      );
      if (
        !deadline &&
        error instanceof AggregateError &&
        error.errors[0] instanceof AdmissionChallengeError
      )
        return { kind: "failed", reference, message: error.errors[0].message };
      if (error instanceof AdmissionChallengeError)
        return { kind: "failed", reference, message: error.message };
      return {
        kind: "failed",
        reference,
        message: reportAdmissionFailure(
          error,
          deadline ? fallback : "challenge",
        ),
      };
    } finally {
      if (this.attempt === controller) this.attempt = null;
    }
  }

  /**
   * Aborts the active create or join attempt. A later completion is treated
   * as cancelled and cannot publish identity.
   */
  cancelAdmission(): void {
    const attempt = this.attempt;
    this.attempt = null;
    attempt?.abort();
  }

  /**
   * Revalidates a stored admission before reconnecting. Matching membership
   * admits. Definitive rejection and a missing room clear identity. Transient
   * failure keeps the stored admission for normal socket recovery.
   */
  async revalidateStoredAdmission(roomId: string): Promise<RevalidationResult> {
    this.cancelRevalidation();
    const admission = this.ports.identity.read(roomId);
    if (!admission) return { kind: "none" };

    const controller = new AbortController();
    this.revalidation = controller;
    let deadline: AbortSignal | undefined;
    try {
      // A stalled GET must yield to authenticated socket recovery. The
      // request deadline never extends the server's membership grace.
      deadline = this.requestDeadline();
      const [membership, error] = await this.ports.roomsApi.verifyMembership(
        roomId,
        admission.token,
        AbortSignal.any([controller.signal, deadline]),
      );
      if (controller.signal.aborted) return { kind: "cancelled" };
      if (deadline.aborted) return { kind: "admitted", admission };
      if (
        membership &&
        membership.roomId === admission.roomId &&
        membership.participantId === admission.participantId
      )
        return { kind: "admitted", admission };
      if (membership || (error !== null && DEFINITIVE_REJECTION.has(error))) {
        this.ports.identity.clear(roomId);
        return { kind: "rejected" };
      }
      if (error === "ROOM_UNAVAILABLE") {
        this.ports.identity.clear(roomId);
        return { kind: "unavailable" };
      }
      return { kind: "admitted", admission };
    } catch {
      if (controller.signal.aborted) return { kind: "cancelled" };
      if (deadline?.aborted) return { kind: "admitted", admission };
      // Recovery is the stored identity plus socket reconnect. The thrown
      // value is omitted so a token or provider detail cannot be logged.
      console.warn("Room session could not be revalidated.");
      return { kind: "admitted", admission };
    } finally {
      if (this.revalidation === controller) this.revalidation = null;
    }
  }

  /**
   * Aborts in-flight membership revalidation. A stale membership response
   * cannot admit, reject or clear identity after this call.
   */
  cancelRevalidation(): void {
    this.revalidation?.abort();
  }

  /**
   * Clears stored identity after an established room connection becomes
   * unavailable so the join form can ask the participant to enter again.
   */
  rejectUnavailableSession(roomId: string): void {
    this.ports.identity.clear(roomId);
  }
}
