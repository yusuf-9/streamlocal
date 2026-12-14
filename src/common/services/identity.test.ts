import { expect, test } from "vitest";
import { createRoomIdentity } from "./identity";

test("identity is instance-local and clears without persisting", () => {
  const first = createRoomIdentity();
  first.admitted({
    roomId: "room",
    participantId: "id",
    token: "fixture",
    createdAt: 0,
    expiresAt: 10,
    isHost: true,
  });
  expect(first.read("room")?.token).toBe("fixture");
  expect(createRoomIdentity().read("room")).toBeNull();
  expect(first.read("other")).toBeNull();
  first.clear("room");
  expect(first.read("room")).toBeNull();
});
