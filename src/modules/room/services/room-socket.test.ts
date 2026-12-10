import { describe, expect, it } from "vitest";
import { roomSessionEnded } from "./room-socket";

describe("room session end codes", () => {
  it("ends the socket session for a missing room the same way as an expired one", () => {
    expect(roomSessionEnded("ROOM_NOT_FOUND")).toBe(true);
    expect(roomSessionEnded("ROOM_EXPIRED")).toBe(true);
    expect(roomSessionEnded("SESSION_INVALID")).toBe(true);
    expect(roomSessionEnded("SESSION_EXPIRED")).toBe(true);
    expect(roomSessionEnded("INTERNAL")).toBe(false);
  });
});
