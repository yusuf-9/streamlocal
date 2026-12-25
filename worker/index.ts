import { createWorker } from "./factory";
import { purgeBugReports } from "./core/server/bug-reports";
import { purgeErrors } from "./core/server/client-errors";
import type { WorkerBindings } from "./types";

export default {
  ...createWorker(),
  async scheduled(event: ScheduledController, env: WorkerBindings) {
    await Promise.all([
      purgeErrors(env.CLIENT_ERRORS, event.scheduledTime),
      purgeBugReports(env.CLIENT_ERRORS, event.scheduledTime),
    ]);
  },
};
export { Room } from "./core/rooms";
