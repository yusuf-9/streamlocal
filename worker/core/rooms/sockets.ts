import { z } from "zod";
import { uuidSchema } from "../../../src/shared/contracts/domain";
import type { ServerMessage } from "../../../src/shared/contracts/realtime";
import type { Principal } from "./authorization";

export const principalSchema = z.strictObject({
  roomId: uuidSchema,
  participantId: uuidSchema,
});

/**
 * Uses hibernation attachments as the authoritative connection registry.
 * Invalidating an attachment before closure fences any delayed callbacks.
 */
export class RoomSockets {
  constructor(
    private readonly context: Pick<
      DurableObjectState,
      "getWebSockets" | "acceptWebSocket"
    >,
  ) {}

  /**
   * Displaces a prior socket for this participant without dropping presence.
   * Other participants keep their existing sockets and event sequence.
   */
  accept(socket: WebSocket, principal: Principal): void {
    for (const previous of this.context.getWebSockets(principal.participantId))
      this.close(previous, 1000, "Replaced");
    this.context.acceptWebSocket(socket, [principal.participantId]);
    socket.serializeAttachment(principal);
  }

  /**
   * Reads the authenticated identity established during upgrade. Revoked and
   * superseded sockets have no attachment and cannot trigger room operations.
   */
  identity(socket: WebSocket): Principal | null {
    const identity = principalSchema.safeParse(socket.deserializeAttachment());
    return identity.success ? identity.data : null;
  }

  /**
   * Rebuilds presence after hibernation from live sockets rather than local
   * memory. A closing socket is already ineligible for host succession.
   */
  connected(): Set<string> {
    const ids = new Set<string>();
    for (const socket of this.context.getWebSockets()) {
      const principal = this.identity(socket);
      if (principal && socket.readyState === WebSocket.OPEN)
        ids.add(principal.participantId);
    }
    return ids;
  }

  /**
   * Queues an ordered frame. If transport fails, closes that socket so normal
   * reconciliation can begin grace without affecting other recipients.
   */
  send(
    socket: Pick<WebSocket, "send" | "readyState" | "close">,
    message: ServerMessage,
  ): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    const frame = JSON.stringify(message);
    try {
      socket.send(frame);
    } catch {
      // The close callback still needs the attachment to start grace.
      if (socket.readyState === WebSocket.OPEN)
        socket.close(1011, "Connection lost");
    }
  }

  /**
   * Publishes committed mutations only to current sockets, optionally
   * excluding the participant receiving a snapshot or private acknowledgement.
   */
  broadcast(events: readonly ServerMessage[], excluded?: string): void {
    for (const socket of this.context.getWebSockets()) {
      const principal = this.identity(socket);
      if (
        !principal ||
        principal.participantId === excluded ||
        socket.readyState !== WebSocket.OPEN
      )
        continue;
      for (const event of events) this.send(socket, event);
    }
  }

  /**
   * Delivers the terminal event before closing accepted connections.
   * Closure is idempotent and callbacks cannot mutate a terminating room.
   */
  closeRoom(reason: "EXPIRED" | "TERMINATED"): void {
    this.broadcast([{ type: "room.closed", payload: { reason } }]);
    for (const socket of this.context.getWebSockets())
      this.close(socket, 1000, "Room closed");
  }

  /**
   * Revokes socket authority before sending the specified closing frame.
   * A socket already closed by the runtime needs no additional frame.
   */
  close(socket: WebSocket, code: number, reason: string): void {
    socket.serializeAttachment(null);
    if (
      socket.readyState === WebSocket.OPEN ||
      socket.readyState === WebSocket.CLOSING
    )
      socket.close(code, reason);
  }
}
