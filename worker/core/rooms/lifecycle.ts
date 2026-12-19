import type { Room } from "../../../src/shared/contracts/domain";
import type { RoomCleanup } from "./cleanup";
import type { RoomMembership } from "./membership";
import type { RoomRepository } from "./repository";
import type { RoomSockets } from "./sockets";

interface TerminationRequest {
  socket: WebSocket;
  requestId: string;
}

/**
 * Coordinates deadline enforcement, terminal notification and the single
 * persistent alarm. SQLite and live hibernating sockets are the sources of
 * state, so constructing the coordinator does not initialize any storage.
 */
export class RoomLifecycle {
  constructor(
    private readonly context: DurableObjectState,
    private readonly repository: RoomRepository,
    private readonly membership: RoomMembership,
    private readonly sockets: RoomSockets,
    private readonly cleanup: RoomCleanup,
  ) {}

  /**
   * Enforces room expiry and reconciles current reservations before a command
   * or admission. Looking up an unknown room never initializes its database.
   */
  activeRoom(now: number): Room | null {
    const room = this.repository.findRoom();
    if (!room || room.status !== "ACTIVE") return null;
    if (room.expiresAt <= now) {
      this.context.waitUntil(this.terminate(room, now));
      return null;
    }
    return this.reconcile(room, now);
  }

  /**
   * Revokes access durably before acknowledging the host and broadcasting
   * closure. The alarm then owns external deletion and any retries.
   */
  async terminate(
    room: Room,
    now: number,
    request?: TerminationRequest,
  ): Promise<void> {
    this.cleanup.begin(room.id, now);
    const scheduled = this.context.storage.setAlarm(now);
    if (request) {
      this.sockets.send(request.socket, {
        type: "room.terminated",
        requestId: request.requestId,
        payload: {},
      });
    }
    this.sockets.closeRoom(request ? "TERMINATED" : "EXPIRED");
    await scheduled;
  }

  /**
   * Schedules the earliest remaining active-room deadline after a committed
   * membership change. Empty rooms retain their fixed expiry deadline.
   */
  schedule(room: Room): Promise<void> {
    const current = this.repository.findRoom();
    if (current?.status !== "ACTIVE") return Promise.resolve();
    return this.context.storage.setAlarm(
      Math.min(
        this.membership.nextDeadline(room),
        this.cleanup.nextDeadline() ?? Infinity,
      ),
    );
  }

  /**
   * Handles all work due at wake-up. When an alarm detects expiry it can
   * perform cleanup directly after publishing closure and marking the room.
   */
  async alarm(now: number): Promise<void> {
    const room = this.repository.findRoom();
    if (!room) return;
    if (room.status === "ACTIVE" && room.expiresAt > now) {
      const current = this.reconcile(room, now);
      await this.cleanup.run();
      await this.schedule(current);
      return;
    }
    if (room.status === "ACTIVE") {
      this.cleanup.begin(room.id, now);
      this.sockets.closeRoom("EXPIRED");
    }
    await this.cleanup.run();
    const next = this.cleanup.nextDeadline(true);
    if (next === null) await this.context.storage.deleteAll();
    else await this.context.storage.setAlarm(next);
  }

  private reconcile(room: Room, now: number): Room {
    const events = this.membership.reconcile(
      room,
      this.sockets.connected(),
      now,
    );
    if (events.length === 0) return room;
    this.sockets.broadcast(events);
    const current = this.repository.findRoom();
    if (!current) throw new Error("Room disappeared during reconciliation.");
    return current;
  }
}
