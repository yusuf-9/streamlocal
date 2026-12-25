import {
  invitationSchema,
  EXPIRED_CHALLENGE_MESSAGE,
  type MembershipResponse,
} from "../../../src/shared/contracts/http";
import { ExpiredChallengeError } from "../../services/turnstile";
import { uuidSchema } from "../../../src/shared/contracts/domain";
import {
  ROOM_SHELL_ASSET,
  ROOM_PATH_PATTERN,
  publicPages,
} from "../../../src/shared/contracts/paths";
import { readBearer, readSocketOffer } from "../auth";
import { getMetrics } from "./metrics";
import { storeBugReport } from "./bug-reports";
import { storeClientError } from "./client-errors";
import { errorResponse, ServiceFailure, unavailable } from "./errors";
import { readAdmission, admitParticipant } from "./admission";
import { prepareMediaRedirect } from "./media";
import { apiRoute, type ApiRoute } from "./routes";
import type { ServerDependencies } from "./dependencies";
export type { RoomTransport } from "./dependencies";

const legacyPaths = /^\/(?:rooms|media|playlists)(?:\/|$)/;

/**
 * Authenticates requests at the Worker boundary and delegates authorization to the room.
 * Expected failures use canonical error codes. Unexpected exceptions are translated without raw diagnostics.
 */
export class Server {
  constructor(private readonly dependencies: ServerDependencies) {}

  /**
   * Accepts a route already recognized by the Worker or resolves it here
   * when a test fixture constructs the server directly.
   */
  async fetch(
    request: Request,
    route: ApiRoute | null = apiRoute(new URL(request.url).pathname),
  ): Promise<Response> {
    try {
      return await this.route(request, route);
    } catch (error: unknown) {
      if (error instanceof ExpiredChallengeError)
        return errorResponse(
          "CHALLENGE_FAILED",
          undefined,
          EXPIRED_CHALLENGE_MESSAGE,
        );
      if (error instanceof ServiceFailure) return unavailable(error.reason);
      if (!route) return unavailable("configuration");
      return unavailable(route.kind);
    }
  }

  private async route(
    request: Request,
    route: ApiRoute | null,
  ): Promise<Response> {
    if (!route) return publicResponse(request, this.dependencies.assets);
    if (route.kind === "metrics")
      return request.method === "GET"
        ? getMetrics(this.dependencies.clientErrors)
        : errorResponse("INVALID_INPUT", 405);
    if (route.kind === "bugReport")
      return storeBugReport(
        request,
        this.dependencies.clientErrors,
        this.dependencies.clock,
      );
    if (route.kind === "clientError")
      return storeClientError(
        request,
        this.dependencies.clientErrors,
        this.dependencies.clock,
      );
    if (request.method !== (route.kind === "admission" ? "POST" : "GET"))
      return errorResponse("INVALID_INPUT", 405);
    if (
      route.roomId !== undefined &&
      !uuidSchema.safeParse(route.roomId).success
    )
      return errorResponse("INVALID_INPUT");
    switch (route.kind) {
      case "invitation": {
        const invitation = await this.dependencies.rooms.invitation(
          route.roomId.toLowerCase(),
        );
        return invitation
          ? Response.json(invitationSchema.parse(invitation), {
              headers: { "Cache-Control": "no-store" },
            })
          : errorResponse("ROOM_UNAVAILABLE");
      }
      case "admission":
        return this.admit(request, route.roomId?.toLowerCase());
      case "socket":
        return this.socket(request, route.roomId);
      case "membership":
        return this.membership(request, route.roomId);
      case "media":
        if (!uuidSchema.safeParse(route.videoId).success)
          return errorResponse("INVALID_INPUT");
        return this.media(request, route.roomId, route.videoId, route.name);
    }
  }

  /**
   * Validates the bounded body before requesting one Siteverify result. Only
   * committed admissions are signed and returned with a non-cacheable response.
   */
  private async admit(request: Request, roomId?: string): Promise<Response> {
    const [input, status] = await readAdmission(request, roomId === undefined);
    if (!input) return errorResponse("INVALID_INPUT", status);
    const [response, error] = await admitParticipant(
      this.dependencies,
      input,
      roomId,
    );
    if (!response) {
      if (error === "UNAVAILABLE")
        return unavailable(roomId ? "admission" : "create");
      return errorResponse(error);
    }
    this.dependencies.recordAdmission?.(roomId === undefined);
    return Response.json(response, {
      status: 201,
      headers: { "Cache-Control": "no-store" },
    });
  }

  private async socket(request: Request, roomId: string): Promise<Response> {
    const token = readSocketOffer(request);
    const principal =
      token &&
      (await this.dependencies.sessions.verify(token, roomId.toLowerCase()));
    return principal
      ? this.dependencies.rooms.upgrade(principal)
      : errorResponse("UNAUTHORIZED");
  }

  private async membership(
    request: Request,
    roomId: string,
  ): Promise<Response> {
    const token = readBearer(request);
    const principal =
      token &&
      (await this.dependencies.sessions.verify(token, roomId.toLowerCase()));
    if (!principal) return errorResponse("UNAUTHORIZED");
    const error = await this.dependencies.rooms.checkMembership(principal);
    if (error) return errorResponse(error);
    const membership: MembershipResponse = {
      roomId: principal.roomId,
      participantId: principal.participantId,
    };
    return Response.json(membership, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  private async media(
    request: Request,
    roomId: string,
    videoId: string,
    name: string,
  ): Promise<Response> {
    const token = readBearer(request);
    const principal =
      token &&
      (await this.dependencies.sessions.verify(token, roomId.toLowerCase()));
    if (!principal) return errorResponse("UNAUTHORIZED");

    const destination = await prepareMediaRedirect(
      this.dependencies,
      principal,
      videoId,
      name,
    );
    if (!destination) return errorResponse("FORBIDDEN");
    return new Response(null, {
      status: 307,
      headers: {
        Location: destination,
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  }
}

/**
 * Serves public assets and the private room shell without API credentials.
 * Legacy and unknown API paths never fall through to the SPA.
 */
export async function publicResponse(
  request: Request,
  assets: Pick<Fetcher, "fetch">,
  developmentFallback = false,
): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (path === "/api" || path.startsWith("/api/") || legacyPaths.test(path))
    return errorResponse("NOT_FOUND");
  if (path === "/room" || path === "/room/" || ROOM_PATH_PATTERN.test(path)) {
    const target = new URL(ROOM_SHELL_ASSET, request.url);
    let asset = await assets.fetch(
      new Request(target, { method: request.method }),
    );
    if (asset.status === 404 && developmentFallback) {
      // Vite dev uses the same browser entry before prerendering.
      asset = await assets.fetch(
        new Request(new URL("/index.html", target), { method: request.method }),
      );
    }
    const response = new Response(asset.body, asset);
    response.headers.set("X-Robots-Tag", "noindex");
    response.headers.set("X-Frame-Options", "DENY");
    return response;
  }
  const response = await assets.fetch(request);
  if (response.status !== 404) return response;
  if (Object.hasOwn(publicPages, path.replace(/\/$/, "") || "/")) {
    if (!developmentFallback) return response;
    return assets.fetch(
      new Request(new URL("/index.html", request.url), {
        method: request.method,
      }),
    );
  }
  if (
    (request.method !== "GET" && request.method !== "HEAD") ||
    !request.headers.get("Accept")?.includes("text/html") ||
    path.startsWith("/assets/") ||
    /\.[^/]+$/.test(path)
  ) {
    return response;
  }

  // Mount the wildcard route in an empty root. Production index.html
  // contains the prerendered homepage and would cause a hydration mismatch.
  const entry = developmentFallback ? "/index.html" : ROOM_SHELL_ASSET;
  const shell = await assets.fetch(
    new Request(new URL(entry, request.url), { method: request.method }),
  );
  if (shell.status !== 200) return response;
  return new Response(shell.body, { status: 404, headers: shell.headers });
}
