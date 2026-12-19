import { createWorker } from "./factory";
import { purgeErrors } from "./core/server/client-errors";
import type { WorkerBindings } from "./types";

export default {
  ...createWorker(),
  async scheduled(event: ScheduledController, env: WorkerBindings) {
    await purgeErrors(env.CLIENT_ERRORS, event.scheduledTime);
  },
};
export { Room } from "./core/rooms";
