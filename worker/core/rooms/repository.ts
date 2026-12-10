import { ROOM_SCHEMA } from "./schema";

export interface RoomRecord {
  recordId: string;
  recordType: string;
  payload: unknown;
  createdAt: number;
}

export interface RoomMetadata {
  roomId: string;
  createdAt: number;
  expiresAt: number;
  status: "active" | "expired";
}

/** Persistence port for room state. The Durable Object SQL API is the adapter. */
export interface RoomStore {
  readRoomId(): string | null;
  readRoom(): RoomMetadata | null;
  initializeRoom(roomId: string, createdAt: number, expiresAt: number): void;
  listRecords(recordType?: string): RoomRecord[];
  writeRecord(record: RoomRecord): void;
  deleteRecord(recordId: string): void;
  updateRoomStatus(status: "active" | "expired"): void;
}

export interface SqlStorageLike {
  exec(
    query: string,
    ...bindings: SqlStorageValue[]
  ): Iterable<Record<string, unknown>>;
}

export default class RoomRepository implements RoomStore {
  constructor(private readonly sql: SqlStorageLike) {
    for (const statement of ROOM_SCHEMA) {
      this.sql.exec(statement);
    }
  }

  public readRoomId(): string | null {
    return this.readRoom()?.roomId ?? null;
  }

  public readRoom(): RoomMetadata | null {
    const row = [
      ...this.sql.exec(
        "SELECT room_id, created_at, expires_at, status FROM room_data LIMIT 1",
      ),
    ][0] as
      | {
          room_id: string;
          created_at: number;
          expires_at: number;
          status: string;
        }
      | undefined;
    if (!row || (row.status !== "active" && row.status !== "expired")) {
      return null;
    }
    return {
      roomId: row.room_id,
      createdAt: Number(row.created_at),
      expiresAt: Number(row.expires_at),
      status: row.status,
    };
  }

  public initializeRoom(
    roomId: string,
    createdAt: number,
    expiresAt: number,
  ): void {
    this.sql.exec(
      "INSERT OR IGNORE INTO room_data (room_id, created_at, expires_at, status) VALUES (?, ?, ?, 'active')",
      roomId,
      createdAt,
      expiresAt,
    );
  }

  public listRecords(recordType?: string): RoomRecord[] {
    const rows = recordType
      ? this.sql.exec(
          "SELECT * FROM room_records WHERE record_type = ? ORDER BY created_at",
          recordType,
        )
      : this.sql.exec("SELECT * FROM room_records ORDER BY created_at");
    return [...rows].map((row) => ({
      recordId: String(row.record_id),
      recordType: String(row.record_type),
      payload: JSON.parse(String(row.payload)) as unknown,
      createdAt: Number(row.created_at),
    }));
  }

  public writeRecord(record: RoomRecord): void {
    this.sql.exec(
      "INSERT OR REPLACE INTO room_records (record_id, record_type, payload, created_at) VALUES (?, ?, ?, ?)",
      record.recordId,
      record.recordType,
      JSON.stringify(record.payload),
      record.createdAt,
    );
  }

  public deleteRecord(recordId: string): void {
    this.sql.exec("DELETE FROM room_records WHERE record_id = ?", recordId);
  }

  public updateRoomStatus(status: "active" | "expired"): void {
    this.sql.exec("UPDATE room_data SET status = ?", status);
  }
}
