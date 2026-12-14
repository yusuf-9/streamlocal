import type { FetchAdapter } from "@/common/services/fetch";
import type { RoomIdentity } from "@/common/services/identity";
import {
  admissionRequestSchema,
  admissionResponseSchema,
  type AdmissionResponse,
  type ErrorCode,
  type Result,
} from "@/shared/contracts/http";
import { CREATE_AND_JOIN_PATH, joinPath } from "@/shared/contracts/paths";
import { uuidSchema } from "@/shared/contracts/domain";

/**
 * Handles the admission wire contract and records validated identities in memory.
 * The M0 shell leaves this adapter idle until the M1 admission views are wired.
 */
export class RoomsApi {
  constructor(
    private readonly http: FetchAdapter,
    private readonly identity: RoomIdentity,
  ) {}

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

  private async admit(
    path: string,
    input: unknown,
    signal?: AbortSignal,
    roomId?: string,
  ): Promise<Result<AdmissionResponse, ErrorCode>> {
    const parsed = admissionRequestSchema.safeParse(input);
    if (!parsed.success) return [null, "INVALID_INPUT"];
    const result = await this.http.json(path, admissionResponseSchema, {
      body: parsed.data,
      signal,
    });
    const [admission] = result;
    if (
      admission &&
      (signal?.aborted || (roomId !== undefined && roomId !== admission.roomId))
    )
      return [null, "UNAVAILABLE"];
    if (admission) this.identity.admitted(admission);
    return result;
  }
}
