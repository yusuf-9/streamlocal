import { describe, expect, it } from "vitest";
import { SqliteRoomRepository } from "./repository";
import { MemorySqlFake } from "../testing/memory-sql-fake";

describe("SqliteRoomRepository", () => {
  it("stores room records and reads them back by type", () => {
    const repository = new SqliteRoomRepository(new MemorySqlFake());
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
});
