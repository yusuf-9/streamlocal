import type { Room } from "../core/rooms";

export interface WorkerBindings extends Record<string, unknown> {
  ASSETS: Fetcher;
  ROOMS: DurableObjectNamespace<Room>;
  CLIENT_ERRORS: D1Database;
  MEDIA: R2Bucket;
  JWT_SECRET: string;
}
