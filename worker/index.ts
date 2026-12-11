import Config from "./core/config";
import SessionService from "./core/auth";
import RoomService from "./core/rooms/service";
import Server from "./core/server";
import { Room } from "./core/rooms";
import { R2PrivateStorage } from "./services/r2-storage";
import type { Env } from "./types";

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    const config = new Config(env);
    return new Server({
      config,
      sessions: new SessionService(config.jwt.secret),
      rooms: new RoomService(env.ROOMS),
      assets: env.ASSETS,
      storage: new R2PrivateStorage(env.MEDIA, config),
    }).fetch(request);
  },
};

export { Room };
