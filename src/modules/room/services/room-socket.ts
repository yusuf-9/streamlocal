import { socketPath } from "@/shared/contracts/paths";
import {
  ROOM_PROTOCOL,
  parseServerFrame,
  type ServerMessage,
} from "@/shared/contracts/realtime";

export type SocketPort = Pick<
  WebSocket,
  "addEventListener" | "removeEventListener" | "send" | "close"
>;

interface SocketDependencies {
  origin: string;
  roomId: string;
  token: string;
  createSocket: (url: string, protocols: string[]) => SocketPort;
  deliver: (event: ServerMessage) => void;
  invalid?: () => void;
}

/**
 * Opens a browser WebSocket with two subprotocol offers and validates inbound frames.
 * Dispose the connection when its room scope ends.
 */
export function openRoomSocket(input: SocketDependencies): {
  socket: SocketPort;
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
    else input.invalid?.();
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
