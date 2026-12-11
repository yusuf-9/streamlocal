import type Config from "../config";
import type SessionService from "../auth";
import type RoomService from "../rooms/service";
import type { TurnstileVerifier } from "../../services/turnstile";
import CustomError from "../../utility-types/error";
import { errorResponse } from "./errors";
import HealthRouter from "./routers/health";
import ConfigRouter from "./routers/config";
import RoomRouter from "./routers/rooms";
import VideoRouter from "./routers/videos";
import MediaRouter from "./routers/media";
import type { PrivateObjectStorage } from "../../services/r2-storage";

export interface ServerDependencies {
  config: Config;
  sessions: SessionService;
  rooms: RoomService;
  assets: Pick<Fetcher, "fetch">;
  storage: PrivateObjectStorage;
  turnstile?: TurnstileVerifier;
}

interface Router {
  handle(
    request: Request,
    url: URL,
  ): Response | null | Promise<Response | null>;
}

/** Composition of the Worker HTTP surface. Routes delegate to domain routers. */
export default class Server {
  private readonly config: Config;
  private readonly assets: Pick<Fetcher, "fetch">;
  private readonly routers: Router[];

  constructor(dependencies: ServerDependencies) {
    this.config = dependencies.config;
    this.assets = dependencies.assets;
    this.routers = [
      new HealthRouter(this.config.app.environment),
      new ConfigRouter(this.config),
      new RoomRouter(
        this.config,
        dependencies.sessions,
        dependencies.rooms,
        dependencies.turnstile,
      ),
      new VideoRouter(dependencies.sessions, dependencies.rooms, this.config),
      new MediaRouter(
        this.config,
        dependencies.sessions,
        dependencies.rooms,
        dependencies.storage,
      ),
    ];
  }

  public async fetch(request: Request): Promise<Response> {
    try {
      return await this.route(request);
    } catch (error) {
      return errorResponse(error);
    }
  }

  private async route(request: Request): Promise<Response> {
    const url = new URL(request.url);

    for (const router of this.routers) {
      const response = await router.handle(request, url);
      if (response) return response;
    }

    if (url.pathname.startsWith("/api/")) {
      throw new CustomError(404, "NOT_FOUND", "API route not found.");
    }
    return this.assets.fetch(request);
  }
}
