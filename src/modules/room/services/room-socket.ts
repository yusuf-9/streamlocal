import { socketPath } from "@/shared/contracts/paths";
import {
  ROOM_PROTOCOL,
  parseServerFrame,
  type ServerMessage,
} from "@/shared/contracts/realtime";

interface SocketDependencies {
  origin: string;
  roomId: string;
  token: string;
  createSocket: (url: string, protocols: string[]) => WebSocket;
  deliver: (event: ServerMessage) => void;
}

/**
 * Opens a browser WebSocket with two subprotocol offers and validates inbound frames.
 * Dispose the connection when its room scope ends.
 */
export function openRoomSocket(input: SocketDependencies): {
  socket: WebSocket;
  dispose: () => void;
} {
  const url = new URL(socketPath(input.roomId), input.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const socket = input.createSocket(url.toString(), [
    ROOM_PROTOCOL,
    input.token,
  ]);
  const receive = (event: MessageEvent<unknown>) => {
    const parsed = parseServerFrame(event.data);
    if (parsed) input.deliver(parsed);
  };
  socket.addEventListener("message", receive);
  return {
    socket,
    dispose() {
      socket.removeEventListener("message", receive);
      socket.close();
    },
  };
}
