import { expect, test, vi } from "vitest";
import { RoomSockets } from "./sockets";

test("a failed send closes transport without revoking its disconnect attachment", () => {
  const close = vi.fn();
  const sockets = new RoomSockets({
    getWebSockets: vi.fn(),
    acceptWebSocket: vi.fn(),
  });
  const socket = {
    readyState: WebSocket.OPEN,
    send: () => {
      throw { code: "transport-fixture" };
    },
    close,
  };
  sockets.send(socket, {
    type: "host.changed",
    payload: { participantId: null },
  });
  expect(close).toHaveBeenCalledExactlyOnceWith(1011, "Connection lost");
});
