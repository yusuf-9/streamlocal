import { env, exports } from "cloudflare:workers";
import { expect, test } from "vitest";
import { purgeBugReports } from "../../worker/core/server/bug-reports";
import { applyMigrations } from "./migrations";
import { NOW } from "./worker";

const origin = "https://fixture.invalid";
const url = origin + "/api/bug-reports";
const report = {
  id: crypto.randomUUID(),
  errorId: crypto.randomUUID(),
  roomId: crypto.randomUUID(),
  description: "Screen froze.",
  platform: "iOS",
  browser: "Safari",
};
function submit(
  body: unknown,
  source = origin,
  type = "application/json",
  headers: Record<string, string> = {},
) {
  return exports.default.fetch(url, {
    method: "POST",
    headers: { Origin: source, "Content-Type": type, ...headers },
    body: JSON.stringify(body),
  });
}

test("stores reports once, confirms retries, and expires them at 30 days", async () => {
  await applyMigrations();
  const db = env.CLIENT_ERRORS;
  expect((await submit(report)).status).toBe(204);
  expect((await submit(report)).status).toBe(204);
  const read = () => db.prepare("SELECT * FROM bug_reports").all();
  expect((await read()).results).toEqual([
    expect.objectContaining({
      id: report.id,
      error_id: report.errorId,
      room_id: report.roomId,
      received_at: new Date(NOW).toISOString(),
      description: report.description,
      browser: "Safari",
      platform: "iOS",
      release: expect.any(String),
    }),
  ]);
  await purgeBugReports(db, NOW + 30 * 86400000 - 1);
  expect((await read()).results).toHaveLength(1);
  await purgeBugReports(db, NOW + 30 * 86400000);
  expect((await read()).results).toHaveLength(0);
});

test("accepts null-Origin browser requests only when they are same-origin", async () => {
  const report = {
    id: crypto.randomUUID(),
    description: "Screen froze.",
    platform: "iOS",
    browser: "Safari",
  };
  expect(
    (
      await submit(report, "null", "application/json", {
        "Sec-Fetch-Site": "same-origin",
      })
    ).status,
  ).toBe(204);
  expect(
    (await submit({ ...report, id: crypto.randomUUID() }, "null")).status,
  ).toBe(403);
  expect(
    (
      await submit(
        { ...report, id: crypto.randomUUID() },
        "null",
        "application/json",
        {
          "Sec-Fetch-Site": "cross-site",
        },
      )
    ).status,
  ).toBe(403);
});

test("rejects unsafe submissions and reports unavailable storage", async () => {
  expect((await exports.default.fetch(url)).status).toBe(405);
  expect((await submit(report, "https://other.invalid")).status).toBe(403);
  expect((await submit(report, origin, "text/plain")).status).toBe(415);
  expect((await submit("x".repeat(12289))).status).toBe(413);
  expect(
    (await submit({ ...report, description: "Authorization: Bearer abc" }))
      .status,
  ).toBe(400);
  expect((await submit({ ...report, ip: "invalid" })).status).toBe(400);
  await env.CLIENT_ERRORS.exec("DROP TABLE IF EXISTS bug_reports");
  expect((await submit(report)).status).toBe(503);
});
