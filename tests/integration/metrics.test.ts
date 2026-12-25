import { env, exports } from "cloudflare:workers";
import { expect, test } from "vitest";
import { applyMigrations } from "./migrations";
import { NOW } from "./worker";

const origin = "https://fixture.invalid";
const totals = () => exports.default.fetch(origin + "/api/metrics");
const create = () =>
  exports.default.fetch(origin + "/api/rooms/create-and-join", {
    method: "POST",
    body: JSON.stringify({
      name: "Film",
      displayName: "Host",
      turnstileToken: "fixture",
    }),
  });

test("public metrics expose only aggregate counters across UTC days", async () => {
  await applyMigrations();
  const initial = await totals();
  expect(initial.status).toBe(200);
  expect(initial.headers.get("Cache-Control")).toBe("public, max-age=300");
  expect(await initial.json()).toEqual({
    roomsCreated: 0,
    videosPlayed: 0,
    usersJoined: 0,
  });
  await env.CLIENT_ERRORS.prepare(
    "INSERT INTO daily_metrics(day,rooms_created,videos_played,users_joined) VALUES(?,2,3,4)",
  )
    .bind(new Date(NOW - 1).toISOString().slice(0, 10))
    .run();
  const responses = await Promise.all(Array.from({ length: 5 }, create));
  for (const response of responses) expect(response.status).toBe(201);
  await expect
    .poll(async () => (await totals()).json())
    .toEqual({
      roomsCreated: 7,
      videosPlayed: 3,
      usersJoined: 9,
    });
  expect(
    await env.CLIENT_ERRORS.prepare(
      "SELECT day,rooms_created FROM daily_metrics ORDER BY day DESC LIMIT 1",
    ).first(),
  ).toEqual({ day: "2100-01-01", rooms_created: 5 });
});

test("metrics storage failure does not block room creation", async () => {
  await env.CLIENT_ERRORS.exec("DROP TABLE IF EXISTS daily_metrics");
  expect((await create()).status).toBe(201);
  expect((await totals()).status).toBe(503);
});
