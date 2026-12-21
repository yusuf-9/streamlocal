import type { WorkerBindings } from "../../types";
import type { RoomTransport } from "../server";
import type { Principal } from "./authorization";

/**
 * Delegates verified principals to the corresponding Room Durable Object.
 * The internal upgrade request carries participant identity without raw browser authentication headers.
 */
export function roomTransport(
  namespace: Pick<WorkerBindings["ROOMS"], "getByName">,
): RoomTransport {
  return {
    invitation(roomId) {
      return namespace.getByName(roomId).invitation(roomId);
    },
    async create(roomId, participantId, displayName, name) {
      const result = await namespace
        .getByName(roomId)
        .create(roomId, participantId, displayName, name);
      return "error" in result
        ? [null, result.error]
        : [result.admission, null];
    },
    async join(roomId, participantId, displayName) {
      const result = await namespace
        .getByName(roomId)
        .join(roomId, participantId, displayName);
      return "error" in result
        ? [null, result.error]
        : [result.admission, null];
    },
    checkMembership(principal) {
      return namespace.getByName(principal.roomId).checkMembership(principal);
    },
    upgrade(principal) {
      return namespace
        .getByName(principal.roomId)
        .fetch("https://room.internal/ws", {
          headers: {
            Upgrade: "websocket",
            "X-Room-Id": principal.roomId,
            "X-Room-Participant": principal.participantId,
          },
        });
    },
    authorizeMedia(principal: Principal, videoId: string, name: string) {
      return namespace
        .getByName(principal.roomId)
        .authorizeMedia(principal, videoId, name);
    },
  };
}
