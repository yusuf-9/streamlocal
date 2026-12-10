/**
 * SQLite schema for the room Durable Object. Kept as explicit statements so
 * the repository can create its tables on first touch without a migration tool.
 */
export const ROOM_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS room_data (
    room_id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'expired'))
  )`,
  `CREATE TABLE IF NOT EXISTS room_records (
    record_id TEXT PRIMARY KEY,
    record_type TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
] as const;
