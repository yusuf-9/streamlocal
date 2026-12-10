export interface RoomRecord {
  recordId: string;
  recordType: string;
  payload: unknown;
  createdAt: number;
}

export interface RoomStore {
  readRoomId(): string | null;
  initializeRoom(roomId: string, createdAt: number, expiresAt: number): void;
  listRecords(recordType?: string): RoomRecord[];
  writeRecord(record: RoomRecord): void;
}

export interface SqlStorageLike {
  exec<T = Record<string, unknown>>(
    query: string,
    ...bindings: (string | number)[]
  ): Iterable<T>;
}

export class SqliteRoomRepository implements RoomStore {
  constructor(private readonly sql: SqlStorageLike) {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS room_data (
      room_id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('active', 'expired'))
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS room_records (
      record_id TEXT PRIMARY KEY, record_type TEXT NOT NULL, payload TEXT NOT NULL, created_at INTEGER NOT NULL
    )`);
  }

  readRoomId(): string | null {
    const row = [
      ...this.sql.exec<{ room_id: string }>(
        "SELECT room_id FROM room_data LIMIT 1",
      ),
    ][0];
    return row?.room_id ?? null;
  }

  initializeRoom(roomId: string, createdAt: number, expiresAt: number): void {
    this.sql.exec(
      "INSERT OR IGNORE INTO room_data (room_id, created_at, expires_at, status) VALUES (?, ?, ?, 'active')",
      roomId,
      createdAt,
      expiresAt,
    );
  }

  listRecords(recordType?: string): RoomRecord[] {
    const rows = recordType
      ? this.sql.exec<{
          record_id: string;
          record_type: string;
          payload: string;
          created_at: number;
        }>(
          "SELECT * FROM room_records WHERE record_type = ? ORDER BY created_at",
          recordType,
        )
      : this.sql.exec<{
          record_id: string;
          record_type: string;
          payload: string;
          created_at: number;
        }>("SELECT * FROM room_records ORDER BY created_at");
    return [...rows].map((row) => ({
      recordId: row.record_id,
      recordType: row.record_type,
      payload: JSON.parse(row.payload) as unknown,
      createdAt: row.created_at,
    }));
  }

  writeRecord(record: RoomRecord): void {
    this.sql.exec(
      "INSERT OR REPLACE INTO room_records (record_id, record_type, payload, created_at) VALUES (?, ?, ?, ?)",
      record.recordId,
      record.recordType,
      JSON.stringify(record.payload),
      record.createdAt,
    );
  }
}
