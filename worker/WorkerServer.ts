import Config from "./config";
import { errorResponse, HttpError } from "./errors";
import RoomService from "./rooms/RoomService";
import type { Env } from "./types";

/** Request-scoped Worker application. Dependencies are supplied by the Cloudflare runtime. */
export default class WorkerServer {
  private readonly config: Config;
  private readonly rooms: RoomService;

  constructor(
    private readonly env: Env,
    config?: Config,
    rooms?: RoomService,
  ) {
    this.config = config ?? new Config(env);
    this.rooms = rooms ?? new RoomService(env.ROOMS);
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
    if (url.pathname === "/api/health" && request.method === "GET") {
      return this.json({
        version: 1,
        ok: true,
        service: "streamlocal",
        environment: this.config.app.environment,
      });
    }

    const devRoomMatch = url.pathname.match(
      /^\/api\/_dev\/rooms\/([a-f0-9-]{36})$/i,
    );
    if (
      devRoomMatch &&
      request.method === "POST" &&
      this.config.app.environment === "development" &&
      ["localhost", "127.0.0.1"].includes(url.hostname)
    ) {
      await this.rooms.initializeDevelopmentRoom(devRoomMatch[1]);
      return this.json({ version: 1, ok: true, roomId: devRoomMatch[1] }, 201);
    }

    const socketMatch = url.pathname.match(
      /^\/api\/rooms\/([a-f0-9-]{36})\/socket$/i,
    );
    if (socketMatch && request.method === "GET") {
      return this.rooms.upgradeSocket(socketMatch[1], request);
    }

    if (url.pathname.startsWith("/api/")) {
      throw new HttpError(404, "NOT_FOUND", "API route not found.");
    }
    return this.env.ASSETS.fetch(request);
  }

  private json(body: unknown, status = 200): Response {
    return Response.json(body, {
      status,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
