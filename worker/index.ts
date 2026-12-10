import WorkerServer from "./WorkerServer";
import { Room } from "./rooms/Room";
import type { Env } from "./types";

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return new WorkerServer(env).fetch(request);
  },
};

export { Room };
