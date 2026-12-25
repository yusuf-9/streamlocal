import { metricsSchema } from "../../../src/shared/contracts/metrics";
import { unavailable } from "./errors";

/**
 * Sum only public counters. Missing storage is an outage, whereas a newly
 * migrated table is a real zero for each metric.
 */
export async function getMetrics(
  db: D1Database | undefined,
): Promise<Response> {
  if (!db) return unavailable("metrics");
  const totals = await db
    .prepare(
      `SELECT COALESCE(SUM(rooms_created), 0) AS roomsCreated,
              COALESCE(SUM(videos_played), 0) AS videosPlayed,
              COALESCE(SUM(users_joined), 0) AS usersJoined
         FROM daily_metrics`,
    )
    .first();
  return Response.json(metricsSchema.parse(totals), {
    headers: { "Cache-Control": "public, max-age=300" },
  });
}
