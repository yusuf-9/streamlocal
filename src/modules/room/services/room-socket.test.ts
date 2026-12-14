import { expect, test, vi } from "vitest";
import { openRoomSocket } from "./room-socket";

test("offers the room protocol and credential separately without putting a token in the URL", () => {
  const socket = new EventTarget() as WebSocket;
  const factory = vi.fn(() => socket);
  const deliver = vi.fn();
  openRoomSocket({
    origin: "https://app.invalid",
    roomId: "room",
    token: "fixture",
    createSocket: factory,
    deliver,
  });
  expect(factory).toHaveBeenCalledWith("wss://app.invalid/api/rooms/room/ws", [
    "room-v1",
    "fixture",
  ]);
  socket.dispatchEvent(
    new MessageEvent("message", { data: '{"type":"wrong","payload":{}}' }),
  );
  expect(deliver).not.toHaveBeenCalled();
  socket.dispatchEvent(
    new MessageEvent("message", {
      data: '{"type":"error","payload":{"code":"FORBIDDEN","message":"Permission denied."}}',
    }),
  );
  expect(deliver).toHaveBeenCalledOnce();
});
