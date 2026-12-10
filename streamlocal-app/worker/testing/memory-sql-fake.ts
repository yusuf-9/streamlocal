import type { SqlStorageLike } from "../rooms/repository";

type Row = Record<string, unknown>;

/** Small deterministic fake for repository tests; it intentionally supports only the app's SQL statements. */
export class MemorySqlFake implements SqlStorageLike {
  private room: {
    room_id: string;
    created_at: number;
    expires_at: number;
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

  exec<T = Row>(query: string, ...bindings: (string | number)[]): Iterable<T> {
    const normalized = query.replace(/\s+/g, " ").trim().toUpperCase();
    if (normalized.startsWith("CREATE TABLE")) return [];
    if (normalized.startsWith("INSERT OR IGNORE INTO ROOM_DATA")) {
      if (!this.room)
        this.room = {
          room_id: String(bindings[0]),
          created_at: Number(bindings[1]),
          expires_at: Number(bindings[2]),
        };
      return [];
    }
    if (normalized.startsWith("SELECT ROOM_ID FROM ROOM_DATA"))
      return (this.room
        ? [{ room_id: this.room.room_id }]
        : []) as unknown as T[];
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
    if (normalized.startsWith("SELECT * FROM ROOM_RECORDS WHERE RECORD_TYPE")) {
      return [...this.records.values()]
        .filter((row) => row.record_type === bindings[0])
        .sort((a, b) => a.created_at - b.created_at) as unknown as T[];
    }
    if (normalized.startsWith("SELECT * FROM ROOM_RECORDS")) {
      return [...this.records.values()].sort(
        (a, b) => a.created_at - b.created_at,
      ) as unknown as T[];
    }
    throw new Error(`Unsupported SQL in MemorySqlFake: ${query}`);
  }
}
