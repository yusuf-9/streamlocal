import { recordMetric } from "./services/metrics";
import { developmentAssetFallback } from "../src/shared/config/build-settings";
import { SessionService } from "./core/auth";
import Config from "./core/config";
import type { ServerDependencies } from "./core/server/dependencies";
import { roomTransport } from "./core/rooms/service";
import { apiRoute } from "./core/server/routes";
import { publicResponse, Server } from "./core/server";
import { unavailable } from "./core/server/errors";
import { R2PrivateStorage } from "./services/r2-storage";
import { CloudflareTurnstileVerifier } from "./services/turnstile";
import type { WorkerBindings } from "./types";

type RequestBindings = Record<string, unknown> & {
  CLIENT_ERRORS?: D1Database;
  ASSETS: ServerDependencies["assets"];
  ROOMS: Pick<WorkerBindings["ROOMS"], "getByName">;
  JWT_SECRET: string;
};

type WorkerOptions = Partial<
  Pick<ServerDependencies, "clock" | "randomId" | "signMedia" | "turnstile">
>;

/**
 * Builds the Worker entry with explicit provider and time boundaries.
 * Public routes bypass configuration. API services belong to one request.
 */
export function createWorker(options: WorkerOptions = {}) {
  return {
    async fetch(
      request: Request,
      env: RequestBindings,
      context?: ExecutionContext,
    ): Promise<Response> {
      const route = apiRoute(new URL(request.url).pathname);
      if (!route)
        return publicResponse(request, env.ASSETS, developmentAssetFallback());
      try {
        return createServer(env, options, context).fetch(request, route);
      } catch (error: unknown) {
        if (!(error instanceof Error))
          console.error("Unexpected Worker configuration failure.");
        return unavailable("configuration");
      }
    },
  };
}

function createServer(
  env: RequestBindings,
  options: WorkerOptions,
  context?: ExecutionContext,
): Server {
  const clock = options.clock ?? Date.now;
  const config = new Config(env);
  return new Server({
    clientErrors: env.CLIENT_ERRORS,
    recordAdmission: (created) => {
      if (context)
        recordMetric(
          context,
          env.CLIENT_ERRORS,
          created ? "create" : "join",
          clock(),
        );
    },
    assets: env.ASSETS,
    sessions: new SessionService(config.jwt.secret, clock),
    rooms: roomTransport(env.ROOMS),
    signMedia:
      options.signMedia ??
      ((key, ttl) => new R2PrivateStorage(config, clock).signGet(key, ttl)),
    mediaTtlSeconds: config.app.signedMediaUrlTtlSeconds,
    clock,
    randomId: options.randomId ?? (() => crypto.randomUUID()),
    turnstile: options.turnstile ?? {
      verify: (token) => new CloudflareTurnstileVerifier(config).verify(token),
    },
  });
}
