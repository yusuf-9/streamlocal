import type {
  AdmissionMetadata,
  ErrorCode,
  MembershipResponse,
  Result,
} from "../../../src/shared/contracts/http";
import type { TurnstileVerifier } from "../../services/turnstile";
import { uuidSchema } from "../../../src/shared/contracts/domain";
import {
  CREATE_AND_JOIN_PATH,
  ROOM_SHELL_ASSET,
  JOIN_PATH_PATTERN,
  MEDIA_PATH_PATTERN,
  MEMBERSHIP_PATH_PATTERN,
  SOCKET_PATH_PATTERN,
  ROOM_PATH_PATTERN,
  publicPages,
} from "../../../src/shared/contracts/paths";
import { readBearer, readSocketOffer, type SessionService } from "../auth";
import type { Principal } from "../rooms/authorization";
import type { MediaGrant } from "../rooms/media-authorization";
import { errorResponse } from "./errors";
import { readAdmission } from "./admission";

export interface RoomTransport {
  create(
    roomId: string,
    participantId: string,
    displayName: string,
  ): Promise<Result<AdmissionMetadata, ErrorCode>>;
  join(
    roomId: string,
    participantId: string,
    displayName: string,
  ): Promise<Result<AdmissionMetadata, ErrorCode>>;
  checkMembership(principal: Principal): Promise<ErrorCode | null>;
  upgrade(principal: Principal): Promise<Response>;
  authorizeMedia(
    principal: Principal,
    videoId: string,
    filename: string,
  ): Promise<MediaGrant | null>;
}

interface Dependencies {
  assets: Pick<Fetcher, "fetch">;
  sessions: SessionService;
  rooms: RoomTransport;
  signMedia: (key: string, ttl: number) => Promise<string>;
  mediaTtlSeconds: number;
  clock: () => number;
  randomId: () => string;
  turnstile: TurnstileVerifier;
}

const legacyPaths = /^\/(?:rooms|media|playlists)(?:\/|$)/;

/**
 * Authenticates requests at the Worker boundary and delegates authorization to the room.
 * Expected failures use canonical error codes. Unexpected exceptions are translated without raw diagnostics.
 */
export class Server {
  constructor(private readonly dependencies: Dependencies) {}

  async fetch(request: Request): Promise<Response> {
    try {
      return await this.route(request);
    } catch {
      return errorResponse("UNAVAILABLE");
    }
  }

  private async route(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const socket = SOCKET_PATH_PATTERN.exec(path);
    if (socket) return this.socket(request, socket[1]);
    const membership = MEMBERSHIP_PATH_PATTERN.exec(path);
    if (membership) return this.membership(request, membership[1]);
    const media = MEDIA_PATH_PATTERN.exec(path);
    if (media) return this.media(request, media[1], media[2], media[3]);

    const join = JOIN_PATH_PATTERN.exec(path);
    if (path === CREATE_AND_JOIN_PATH || join) {
      if (request.method !== "POST") return errorResponse("INVALID_INPUT", 405);
      if (join && !uuidSchema.safeParse(join[1]).success)
        return errorResponse("INVALID_INPUT");
      return this.admit(request, join?.[1].toLowerCase());
    }

    return publicResponse(request, this.dependencies.assets);
  }

  /**
   * Validates the bounded body before requesting one Siteverify result. Only
   * committed admissions are signed and returned with a non-cacheable response.
   */
  private async admit(request: Request, roomId?: string): Promise<Response> {
    const [input, status] = await readAdmission(request);
    if (!input) return errorResponse("INVALID_INPUT", status);
    if (!(await this.dependencies.turnstile.verify(input.turnstileToken)))
      return errorResponse("CHALLENGE_FAILED");

    const participantId = this.dependencies.randomId();
    const rooms = this.dependencies.rooms;
    const [admission, error] =
      roomId === undefined
        ? await rooms.create(
            this.dependencies.randomId(),
            participantId,
            input.displayName,
          )
        : await rooms.join(roomId, participantId, input.displayName);
    if (!admission) return errorResponse(error);
    if (admission.expiresAt <= this.dependencies.clock())
      return errorResponse("ROOM_UNAVAILABLE");
    const token = await this.dependencies.sessions.issue(
      admission,
      admission.expiresAt,
    );
    return Response.json(
      { ...admission, token },
      {
        status: 201,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }

  private async socket(request: Request, roomId: string): Promise<Response> {
    if (request.method !== "GET") return errorResponse("INVALID_INPUT", 405);
    if (!uuidSchema.safeParse(roomId).success)
      return errorResponse("INVALID_INPUT");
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
    if (request.method !== "GET") return errorResponse("INVALID_INPUT", 405);
    if (!uuidSchema.safeParse(roomId).success)
      return errorResponse("INVALID_INPUT");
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
    if (request.method !== "GET") return errorResponse("INVALID_INPUT", 405);
    if (
      !uuidSchema.safeParse(roomId).success ||
      !uuidSchema.safeParse(videoId).success
    )
      return errorResponse("INVALID_INPUT");
    const token = readBearer(request);
    const principal =
      token &&
      (await this.dependencies.sessions.verify(token, roomId.toLowerCase()));
    if (!principal) return errorResponse("UNAUTHORIZED");

    const grant = await this.dependencies.rooms.authorizeMedia(
      principal,
      videoId,
      name,
    );
    if (!grant) return errorResponse("FORBIDDEN");

    const ttl = Math.min(
      this.dependencies.mediaTtlSeconds,
      Math.floor((grant.expiresAt - this.dependencies.clock()) / 1000),
    );
    if (ttl <= 0) return errorResponse("FORBIDDEN");
    const destination = await this.dependencies.signMedia(grant.key, ttl);
    const currentGrant = await this.dependencies.rooms.authorizeMedia(
      principal,
      videoId,
      name,
    );
    if (!currentGrant || currentGrant.key !== grant.key)
      return errorResponse("FORBIDDEN");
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

export function isApiEndpoint(path: string): boolean {
  return (
    path === CREATE_AND_JOIN_PATH ||
    JOIN_PATH_PATTERN.test(path) ||
    MEMBERSHIP_PATH_PATTERN.test(path) ||
    SOCKET_PATH_PATTERN.test(path) ||
    MEDIA_PATH_PATTERN.test(path)
  );
}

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
  if (
    developmentFallback &&
    response.status === 404 &&
    Object.hasOwn(publicPages, path.replace(/\/$/, "") || "/")
  ) {
    return assets.fetch(
      new Request(new URL("/index.html", request.url), {
        method: request.method,
      }),
    );
  }
  return response;
}
