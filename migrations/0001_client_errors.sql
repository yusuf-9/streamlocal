CREATE TABLE client_errors (
  id TEXT PRIMARY KEY NOT NULL,
  received_at INTEGER NOT NULL,
  release TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload))
);
CREATE INDEX client_errors_received ON client_errors(received_at);
