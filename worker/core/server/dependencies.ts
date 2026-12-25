import type {
  AdmissionMetadata,
  ErrorCode,
  Result,
} from "../../../src/shared/contracts/http";
import type { TurnstileVerifier } from "../../services/turnstile";
import type { SessionService } from "../auth";
import type { Principal } from "../rooms/authorization";
import type { MediaGrant } from "../rooms/media-authorization";
export interface RoomTransport {
  invitation(roomId: string): Promise<{ name: string } | null>;
  create(
    roomId: string,
    participantId: string,
    displayName: string,
    name: string,
  ): Promise<Result<AdmissionMetadata, ErrorCode>>;
  join(
    roomId: string,
    participantId: string,
    displayName: string,
  ): Promise<Result<AdmissionMetadata, ErrorCode>>;
  checkMembership(principal: Principal): Promise<ErrorCode | null>;
  upgrade(principal: Principal): Promise<Response>;
  authorizeMedia(
    principal: Principal,
    videoId: string,
    filename: string,
  ): Promise<MediaGrant | null>;
}

export interface ServerDependencies {
  clientErrors?: D1Database;
  recordAdmission?: (created: boolean) => void;
  assets: Pick<Fetcher, "fetch">;
  sessions: SessionService;
  rooms: RoomTransport;
  signMedia: (key: string, ttl: number) => Promise<string>;
  mediaTtlSeconds: number;
  clock: () => number;
  randomId: () => string;
  turnstile: TurnstileVerifier;
}
