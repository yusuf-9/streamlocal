import type { Room } from "../core/rooms";

export interface WorkerBindings extends Record<string, unknown> {
  ASSETS: Fetcher;
  ROOMS: DurableObjectNamespace<Room>;
  MEDIA: R2Bucket;
  JWT_SECRET: string;
}
