type MetricEvent = "create" | "join" | "playback.started";

/**
 * Schedule one atomic increment after a successful operation. Failures drop
 * this observation without replaying a potentially committed D1 statement
 * or changing the admission response or playback outcome.
 */
export function recordMetric(
  context: Pick<ExecutionContext, "waitUntil">,
  db: D1Database | undefined,
  event: MetricEvent,
  now: number,
): void {
  if (!db) return;
  try {
    context.waitUntil(increment(db, event, now));
  } catch (error: unknown) {
    console.warn(
      error instanceof Error
        ? "Daily metric scheduling failed."
        : "Unexpected daily metric scheduling failure.",
    );
  }
}

async function increment(db: D1Database, event: MetricEvent, now: number) {
  try {
    await db
      .prepare(
        `INSERT INTO daily_metrics(day, rooms_created, videos_played, users_joined)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(day) DO UPDATE SET
           rooms_created = rooms_created + excluded.rooms_created,
           videos_played = videos_played + excluded.videos_played,
           users_joined = users_joined + excluded.users_joined`,
      )
      .bind(
        new Date(now).toISOString().slice(0, 10),
        Number(event === "create"),
        Number(event === "playback.started"),
        Number(event !== "playback.started"),
      )
      .run();
    return true;
  } catch (error: unknown) {
    console.warn(
      error instanceof Error
        ? "Daily metric write failed."
        : "Unexpected daily metric failure.",
    );
    return false;
  }
}
