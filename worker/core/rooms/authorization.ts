import type { z } from "zod";
import type { Room, uploadSchema } from "../../../src/shared/contracts/domain";
import type { Membership } from "./repository";

export interface Principal {
  readonly roomId: string;
  readonly participantId: string;
}

export interface AuthorizationView {
  readonly room: Room | null;
  readonly participant: Membership | null;
}

type UploadAccess = Pick<
  z.infer<typeof uploadSchema>,
  "status" | "participantId"
>;

export class RoomAuthorization {
  constructor(private readonly graceMs: number) {}

  member(principal: Principal, view: AuthorizationView, now: number): boolean {
    const { room, participant } = view;
    if (
      !room ||
      room.id !== principal.roomId ||
      room.status !== "ACTIVE" ||
      room.expiresAt <= now ||
      participant?.id !== principal.participantId
    )
      return false;
    if (participant.status === "CONNECTED") return true;
    return (
      participant.status === "DISCONNECTED" &&
      participant.disconnectedAt !== null &&
      participant.disconnectedAt + this.graceMs > now
    );
  }

  host(principal: Principal, view: AuthorizationView, now: number): boolean {
    return (
      this.member(principal, view, now) &&
      view.room?.hostParticipantId === principal.participantId
    );
  }

  /**
   * Signed grants require an actively uploading owner. Processing and
   * interrupted uploads must authorize a window before receiving any URL.
   */
  canDeliverGrant(
    principal: Principal,
    view: AuthorizationView,
    upload: UploadAccess | null,
    now: number,
  ): boolean {
    return (
      this.host(principal, view, now) &&
      upload?.participantId === principal.participantId &&
      upload.status === "UPLOADING"
    );
  }
}
