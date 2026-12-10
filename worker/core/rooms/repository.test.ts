import { describe, expect, it } from "vitest";
import RoomRepository from "./repository";
import { MemorySqlFake } from "../../testing/memory-sql-fake";

describe("RoomRepository", () => {
  it("stores room records and reads them back by type", () => {
    const repository = new RoomRepository(new MemorySqlFake());
    repository.initializeRoom("room-1", 100, 200);
    repository.writeRecord({
      recordId: "participant-1",
      recordType: "participant",
      payload: { name: "Ada" },
      createdAt: 110,
    });
    repository.writeRecord({
      recordId: "chat-1",
      recordType: "chat",
      payload: { text: "Hello" },
      createdAt: 120,
    });

    expect(repository.readRoomId()).toBe("room-1");
    expect(repository.listRecords("participant")).toEqual([
      {
        recordId: "participant-1",
        recordType: "participant",
        payload: { name: "Ada" },
        createdAt: 110,
      },
    ]);
  });

  it("reads room expiry and status and deletes a participant record", () => {
    const repository = new RoomRepository(new MemorySqlFake());
    repository.initializeRoom("room-1", 100, 200);
    repository.writeRecord({
      recordId: "participant-1",
      recordType: "participant",
      payload: { name: "Ada" },
      createdAt: 110,
    });

    expect(repository.readRoom()).toEqual({
      roomId: "room-1",
      createdAt: 100,
      expiresAt: 200,
      status: "active",
    });
    repository.deleteRecord("participant-1");
    repository.updateRoomStatus("expired");
    expect(repository.listRecords("participant")).toEqual([]);
    expect(repository.readRoom()?.status).toBe("expired");
  });
});
