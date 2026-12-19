import { developmentAssetFallback } from "../src/shared/config/build-settings";
import { SessionService } from "./core/auth";
import Config from "./core/config";
import { Room } from "./core/rooms";
import { roomTransport } from "./core/rooms/service";
import { apiRoute } from "./core/server/routes";
import { publicResponse, Server } from "./core/server";
import { errorResponse } from "./core/server/errors";
import { R2PrivateStorage } from "./services/r2-storage";
import { CloudflareTurnstileVerifier } from "./services/turnstile";
import type { WorkerBindings } from "./types";

export default {
  fetch(request: Request, env: WorkerBindings): Response | Promise<Response> {
    const route = apiRoute(new URL(request.url).pathname);
    if (!route)
      return publicResponse(request, env.ASSETS, developmentAssetFallback());
    try {
      const clock = Date.now;
      const config = new Config(env);
      const storage = new R2PrivateStorage(config, clock);
      const sessions = new SessionService(config.jwt.secret, clock);
      return new Server({
        assets: env.ASSETS,
        sessions,
        rooms: roomTransport(env.ROOMS),
        signMedia: (key, ttl) => storage.signGet(key, ttl),
        mediaTtlSeconds: config.app.signedMediaUrlTtlSeconds,
        clock,
        randomId: () => crypto.randomUUID(),
        turnstile: {
          verify: (token) =>
            new CloudflareTurnstileVerifier(config).verify(token),
        },
      }).fetch(request, route);
    } catch {
      return errorResponse("UNAVAILABLE");
    }
  },
};

export { Room };
