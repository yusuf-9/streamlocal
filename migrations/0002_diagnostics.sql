CREATE TABLE daily_metrics (
  day TEXT PRIMARY KEY NOT NULL,
  rooms_created INTEGER NOT NULL DEFAULT 0,
  videos_played INTEGER NOT NULL DEFAULT 0,
  users_joined INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE bug_reports (
  id TEXT PRIMARY KEY NOT NULL,
  received_at TEXT NOT NULL,
  description TEXT NOT NULL,
  error_id TEXT,
  room_id TEXT,
  country TEXT,
  browser TEXT NOT NULL,
  platform TEXT NOT NULL,
  release TEXT NOT NULL
);
CREATE INDEX bug_reports_received ON bug_reports(received_at);

CREATE TABLE client_errors_utc (
  id TEXT PRIMARY KEY NOT NULL,
  received_at TEXT NOT NULL CHECK (received_at GLOB '????-??-??T??:??:??.???Z'),
  release TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  room_id TEXT,
  country TEXT
);
INSERT INTO client_errors_utc(id, received_at, release, payload)
SELECT id, strftime('%Y-%m-%dT%H:%M:%fZ', received_at / 1000.0, 'unixepoch'), release, payload
FROM client_errors;
DROP TABLE client_errors;
ALTER TABLE client_errors_utc RENAME TO client_errors;
CREATE INDEX client_errors_received ON client_errors(received_at);
