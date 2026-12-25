import { METRICS_PATH, metricsSchema } from "@/shared/contracts/metrics";
import { reportError } from "@/common/services/error-reporting";
import {
  failureMessages,
  failureReferences,
  type FetchAdapter,
} from "@/common/services/fetch";
import type { RoomIdentity } from "@/common/services/identity";
import {
  createRequestSchema,
  invitationSchema,
  admissionRequestSchema,
  FAILURE_MESSAGES,
  admissionResponseSchema,
  jwtSchema,
  membershipResponseSchema,
  type AdmissionResponse,
  type ErrorCode,
  type MembershipResponse,
  type Result,
} from "@/shared/contracts/http";
import {
  CREATE_AND_JOIN_PATH,
  invitationPath,
  joinPath,
  membershipPath,
} from "@/shared/contracts/paths";
import { uuidSchema } from "@/shared/contracts/domain";

/**
 * Handles the admission wire contract and records validated identities in
 * sessionStorage so the current tab can revalidate a refresh.
 * Only the current, uncancelled admission can publish a validated response.
 */
export class RoomsApi {
  constructor(
    private readonly http: FetchAdapter,
    private readonly identity: RoomIdentity,
  ) {}

  /**
   * Fetch public totals without affecting identity or the admission flow.
   */
  metrics(signal: AbortSignal) {
    return this.http.json(METRICS_PATH, metricsSchema, { signal });
  }

  /**
   * Loads the public title for a validated invitation link.
   */
  invitation(roomId: string, signal: AbortSignal) {
    return this.http.json(invitationPath(roomId), invitationSchema, { signal });
  }

  create(
    input: unknown,
    signal?: AbortSignal,
  ): Promise<Result<AdmissionResponse, ErrorCode>> {
    return this.admit(CREATE_AND_JOIN_PATH, input, signal);
  }

  async join(
    roomId: string,
    input: unknown,
    signal?: AbortSignal,
  ): Promise<Result<AdmissionResponse, ErrorCode>> {
    if (!uuidSchema.safeParse(roomId).success) return [null, "INVALID_INPUT"];
    return this.admit(joinPath(roomId), input, signal, roomId);
  }

  /**
   * Revalidates a stored admission with the server before a page reload
   * reconnects. Only current room membership authorizes the result.
   */
  verifyMembership(
    roomId: string,
    token: string,
    signal?: AbortSignal,
  ): Promise<Result<MembershipResponse, ErrorCode>> {
    if (!uuidSchema.safeParse(roomId).success)
      return Promise.resolve([null, "INVALID_INPUT"]);
    if (!jwtSchema.safeParse(token).success)
      return Promise.resolve([null, "UNAUTHORIZED"]);
    return this.http.json(membershipPath(roomId), membershipResponseSchema, {
      token,
      signal,
    });
  }

  private async admit(
    path: string,
    input: unknown,
    signal?: AbortSignal,
    roomId?: string,
  ): Promise<Result<AdmissionResponse, ErrorCode>> {
    const parsed = (
      roomId ? admissionRequestSchema : createRequestSchema
    ).safeParse(input);
    if (!parsed.success) return [null, "INVALID_INPUT"];
    const result = await this.http.json(path, admissionResponseSchema, {
      body: parsed.data,
      signal,
    });
    const [admission] = result;
    if (
      admission &&
      (signal?.aborted || (roomId !== undefined && roomId !== admission.roomId))
    ) {
      const failure: Result<AdmissionResponse, ErrorCode> = [
        null,
        "UNAVAILABLE",
      ];
      if (!signal?.aborted) {
        const message = FAILURE_MESSAGES.wrongRoom;
        failureMessages.set(failure, message);
        const reference = reportError("join", { message });
        if (reference) failureReferences.set(failure, reference);
      }
      return failure;
    }
    if (admission) this.identity.admitted(admission);
    return result;
  }
}
