import type { SqlStorageLike } from "../core/rooms/repository";

type Row = Record<string, unknown>;

/** Small deterministic fake for repository tests; it intentionally supports only the app's SQL statements. */
export class MemorySqlFake implements SqlStorageLike {
  private room: {
    room_id: string;
    created_at: number;
    expires_at: number;
    status: string;
  } | null = null;
  private readonly records = new Map<
    string,
    {
      record_id: string;
      record_type: string;
      payload: string;
      created_at: number;
    }
  >();

  exec(query: string, ...bindings: SqlStorageValue[]): Iterable<Row> {
    const normalized = query.replace(/\s+/g, " ").trim().toUpperCase();
    if (normalized.startsWith("CREATE TABLE")) return [];
    if (normalized.startsWith("INSERT OR IGNORE INTO ROOM_DATA")) {
      if (!this.room)
        this.room = {
          room_id: String(bindings[0]),
          created_at: Number(bindings[1]),
          expires_at: Number(bindings[2]),
          status: "active",
        };
      return [];
    }
    if (normalized.startsWith("SELECT ROOM_ID FROM ROOM_DATA"))
      return this.room ? [{ room_id: this.room.room_id }] : [];
    if (
      normalized.startsWith(
        "SELECT ROOM_ID, CREATED_AT, EXPIRES_AT, STATUS FROM ROOM_DATA",
      )
    )
      return this.room ? [{ ...this.room }] : [];
    if (normalized.startsWith("UPDATE ROOM_DATA SET STATUS =")) {
      if (this.room) this.room.status = String(bindings[0]);
      return [];
    }
    if (normalized.startsWith("INSERT OR REPLACE INTO ROOM_RECORDS")) {
      const row = {
        record_id: String(bindings[0]),
        record_type: String(bindings[1]),
        payload: String(bindings[2]),
        created_at: Number(bindings[3]),
      };
      this.records.set(row.record_id, row);
      return [];
    }
    if (normalized.startsWith("DELETE FROM ROOM_RECORDS WHERE RECORD_ID =")) {
      this.records.delete(String(bindings[0]));
      return [];
    }
    if (normalized.startsWith("SELECT * FROM ROOM_RECORDS WHERE RECORD_TYPE")) {
      return [...this.records.values()]
        .filter((row) => row.record_type === bindings[0])
        .sort((a, b) => a.created_at - b.created_at);
    }
    if (normalized.startsWith("SELECT * FROM ROOM_RECORDS")) {
      return [...this.records.values()].sort(
        (a, b) => a.created_at - b.created_at,
      );
    }
    throw new Error(`Unsupported SQL in MemorySqlFake: ${query}`);
  }
}
