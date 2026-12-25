import { env, exports } from "cloudflare:workers";
import { test, expect } from "vitest";
import { applyMigrations } from "./migrations";
import { purgeErrors } from "../../worker/core/server/client-errors";
import { NOW } from "./worker";
const origin = "https://fixture.invalid";
function submit(
  data: unknown,
  source = origin,
  headers: Record<string, string> = {},
) {
  return exports.default.fetch(origin + "/api/client-errors", {
    method: "POST",
    headers: { Origin: source, "Content-Type": "application/json", ...headers },
    body: JSON.stringify(data),
  });
}
test("D1 stores one sanitized occurrence and deletes it after 30 days", async () => {
  const db = env.CLIENT_ERRORS;
  await applyMigrations();
  const event = {
    id: crypto.randomUUID(),
    operation: "hls",
    platform: "iOS",
    browser: "Safari",
    rawError: {
      fatal: true,
      details: "manifestLoadError",
      response: { code: 403 },
    },
  };
  expect((await submit(event, "https://other.invalid")).status).toBe(403);
  expect(
    (await submit({ ...event, rawError: { message: "secret" } })).status,
  ).toBe(400);
  expect(
    (await submit({ ...event, rawError: { response: { url: "secret" } } }))
      .status,
  ).toBe(400);
  expect((await submit("x".repeat(5000))).status).toBe(413);
  const roomId = crypto.randomUUID();
  expect((await submit({ ...event, roomId: "invalid" })).status).toBe(400);
  expect((await submit({ ...event, country: "IN" })).status).toBe(400);
  for (const legacy of [
    { operation: "join", rawError: { code: "NAME_TAKEN" } },
    { operation: "socket", rawError: { code: 1008 } },
    { operation: "rejection", rawError: { name: "NotAllowedError" } },
    { operation: "rejection", rawError: { name: "SecurityError" } },
  ]) {
    expect((await submit({ ...event, ...legacy })).status).toBe(204);
  }
  expect(await db.prepare("SELECT id FROM client_errors").first()).toBeNull();
  expect((await submit({ ...event, roomId })).status).toBe(204);
  expect(
    await db
      .prepare("SELECT room_id, received_at FROM client_errors WHERE id=?")
      .bind(event.id)
      .first(),
  ).toEqual({
    room_id: roomId,
    received_at: new Date(NOW).toISOString(),
  });
  expect((await submit({ ...event, operation: "voice" })).status).toBe(204);
  const read = () =>
    db
      .prepare("SELECT payload FROM client_errors WHERE id=?")
      .bind(event.id)
      .first<string>("payload");
  expect(JSON.parse((await read())!)).toEqual(event);
  await purgeErrors(db, NOW + 30 * 86400000 - 1);
  expect(await read()).toBeTruthy();
  await purgeErrors(db, NOW + 30 * 86400000);
  expect(await read()).toBeNull();
});

test("accepts null-Origin browser reports only when they are same-origin", async () => {
  const event = {
    id: crypto.randomUUID(),
    operation: "hls",
    platform: "iOS",
    browser: "Safari",
    rawError: { fatal: true, details: "manifestLoadError" },
  };
  expect(
    (await submit(event, "null", { "Sec-Fetch-Site": "same-origin" })).status,
  ).toBe(204);
  expect(
    (await submit({ ...event, id: crypto.randomUUID() }, "null")).status,
  ).toBe(403);
  expect(
    (
      await submit({ ...event, id: crypto.randomUUID() }, "null", {
        "Sec-Fetch-Site": "cross-site",
      })
    ).status,
  ).toBe(403);
});

test("rejects malformed requests and isolates a missing table", async () => {
  const url = origin + "/api/client-errors";
  expect((await exports.default.fetch(url)).status).toBe(405);
  expect(
    (
      await exports.default.fetch(url, {
        method: "POST",
        headers: { Origin: origin },
        body: "{}",
      })
    ).status,
  ).toBe(415);
  expect(
    (
      await exports.default.fetch(url, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: "{",
      })
    ).status,
  ).toBe(400);
  await env.CLIENT_ERRORS.exec("DROP TABLE IF EXISTS client_errors");
  const response = await submit({
    id: crypto.randomUUID(),
    operation: "runtime",
    browser: "other",
    platform: "other",
    rawError: {},
  });
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    code: "UNAVAILABLE",
    message: "The error report could not be saved.",
  });
});
