import { z } from "zod";

export const METRICS_PATH = "/api/metrics";

/**
 * Anonymous totals since measurement began. Each admission counts once,
 * including the host, independently of subsequent socket connections.
 */
export const metricsSchema = z.strictObject({
  roomsCreated: z.int().nonnegative(),
  videosPlayed: z.int().nonnegative(),
  usersJoined: z.int().nonnegative(),
});

export type Metrics = z.infer<typeof metricsSchema>;
