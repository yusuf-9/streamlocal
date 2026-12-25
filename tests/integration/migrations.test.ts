import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { applyMigrations } from "./migrations";

test("upgrades every existing error row to exact UTC without inventing context", async () => {
  const db = env.CLIENT_ERRORS;
  const legacy = [
    {
      id: crypto.randomUUID(),
      receivedAt: 0,
      storedAt: "1970-01-01T00:00:00.000Z",
      release: "legacy",
      payload: "{}",
    },
    {
      id: crypto.randomUUID(),
      receivedAt: Date.parse("2024-02-29T23:59:59.999Z"),
      storedAt: "2024-02-29T23:59:59.999Z",
      release: "0.1.20",
      payload: JSON.stringify({ operation: "hls", rawError: { fatal: true } }),
    },
    {
      id: crypto.randomUUID(),
      receivedAt: Date.parse("2026-12-23T14:32:08.123Z"),
      storedAt: "2026-12-23T14:32:08.123Z",
      release: "0.1.26",
      payload: JSON.stringify({
        operation: "join",
        rawError: { code: "UNAVAILABLE" },
      }),
    },
  ];
  await applyMigrations(async () => {
    for (const row of legacy)
      await db
        .prepare("INSERT INTO client_errors VALUES (?, ?, ?, ?)")
        .bind(row.id, row.receivedAt, row.release, row.payload)
        .run();
  });

  const rows = await db
    .prepare(
      `SELECT id, received_at, release, payload, room_id, country
         FROM client_errors ORDER BY received_at`,
    )
    .all();
  expect(rows.results).toEqual(
    legacy.map(({ id, storedAt, release, payload }) => ({
      id,
      received_at: storedAt,
      release,
      payload,
      room_id: null,
      country: null,
    })),
  );

  const columns = await db.prepare("PRAGMA table_info(client_errors)").all();
  expect(
    columns.results.map(({ name, type, notnull }) => ({ name, type, notnull })),
  ).toEqual([
    { name: "id", type: "TEXT", notnull: 1 },
    { name: "received_at", type: "TEXT", notnull: 1 },
    { name: "release", type: "TEXT", notnull: 1 },
    { name: "payload", type: "TEXT", notnull: 1 },
    { name: "room_id", type: "TEXT", notnull: 0 },
    { name: "country", type: "TEXT", notnull: 0 },
  ]);
  const objects = await db
    .prepare(
      `SELECT name, type FROM sqlite_schema
        WHERE name IN (
          'client_errors', 'client_errors_received', 'client_errors_utc',
          'daily_metrics', 'bug_reports', 'bug_reports_received'
        )
        ORDER BY name`,
    )
    .all();
  expect(objects.results).toEqual([
    { name: "bug_reports", type: "table" },
    { name: "bug_reports_received", type: "index" },
    { name: "client_errors", type: "table" },
    { name: "client_errors_received", type: "index" },
    { name: "daily_metrics", type: "table" },
  ]);
  const invalidTimestamp = db
    .prepare(
      "INSERT INTO client_errors(id,received_at,release,payload) VALUES(?,?,?,?)",
    )
    .bind(crypto.randomUUID(), "not-utc", "release", "{}");
  await expect(invalidTimestamp.run()).rejects.toThrow();
});
