import {
  createRoomRequestSchema,
  joinRoomRequestSchema,
  roomIdSchema,
  type RoomStatus,
} from "../../../../../src/shared/rest";
import type Config from "../../../config";
import SessionService from "../../../auth";
import type RoomService from "../../../rooms/service";
import {
  CloudflareTurnstileVerifier,
  type TurnstileVerifier,
} from "../../../../services/turnstile";
import CustomError from "../../../../utility-types/error";
import { jsonResponse, readJsonBody } from "../../../../utils";

const ROOM_ID_PATTERN =
  /^\/api\/rooms\/([a-f0-9-]{36})(?:\/(join|session\/renew|leave|socket))?$/i;
const DEVELOPMENT_ROOM_PATTERN = /^\/api\/_dev\/rooms\/([a-f0-9-]{36})$/i;

export default class RoomRouter {
  constructor(
    private readonly config: Config,
    private readonly sessions: SessionService,
    private readonly rooms: RoomService,
    private readonly turnstile?: TurnstileVerifier,
  ) {}

  public async handle(request: Request, url: URL): Promise<Response | null> {
    const developmentMatch = url.pathname.match(DEVELOPMENT_ROOM_PATTERN);
    if (developmentMatch) {
      return this.initializeDevelopmentRoom(request, url, developmentMatch[1]);
    }

    if (url.pathname === "/api/rooms") {
      if (request.method !== "POST") {
        throw new CustomError(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
      }
      return this.createRoom(request, url);
    }

    const roomMatch = url.pathname.match(ROOM_ID_PATTERN);
    if (!roomMatch) return null;

    const roomIdResult = roomIdSchema.safeParse(roomMatch[1]);
    if (!roomIdResult.success) {
      throw new CustomError(400, "INVALID_ROOM_ID", "Room link is invalid.");
    }
    const roomId = roomIdResult.data.toLowerCase();
    const action = roomMatch[2];

    if (!action && request.method === "GET") {
      return this.roomStatus(roomId, request);
    }
    if (action === "join" && request.method === "POST") {
      return this.joinRoom(roomId, request);
    }
    if (action === "session/renew" && request.method === "POST") {
      return this.renewSession(roomId, request);
    }
    if (action === "leave" && request.method === "POST") {
      return this.leaveRoom(roomId, request);
    }
    if (action === "socket" && request.method === "GET") {
      return this.rooms.upgradeSocket(roomId, request);
    }
    throw new CustomError(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
  }

  private async createRoom(request: Request, url: URL): Promise<Response> {
    const body = createRoomRequestSchema.safeParse(await readJsonBody(request));
    if (!body.success) {
      throw new CustomError(
        400,
        "INVALID_REQUEST",
        "Enter a name and complete the security check.",
      );
    }

    await this.verifyTurnstile(body.data.turnstileToken, request);

    const roomId = crypto.randomUUID();
    const { snapshot, token } = await this.rooms.create(
      roomId,
      body.data.displayName,
      Date.now(),
    );

    return jsonResponse(
      {
        version: 1,
        roomId,
        inviteUrl: new URL(`/rooms/${roomId}`, url.origin).toString(),
        snapshot,
        token,
      },
      201,
    );
  }

  private async roomStatus(
    roomId: string,
    request: Request,
  ): Promise<Response> {
    const token = this.sessions.readToken(request);
    if (token) {
      try {
        const snapshot = await this.rooms.restore(roomId, token, Date.now());
        return jsonResponse({ version: 1, kind: "joined", snapshot });
      } catch (error) {
        if (
          !(error instanceof CustomError) ||
          (error.statusCode !== 401 && error.statusCode !== 410)
        ) {
          throw error;
        }
      }
    }

    const status = await this.rooms.status(roomId, Date.now());
    const body: RoomStatus = {
      version: 1,
      kind: status.status,
      roomId: status.roomId,
      expiresAt: status.expiresAt,
      participantCount: status.participantCount,
      maxParticipants: status.maxParticipants,
    };
    return jsonResponse(body);
  }

  private async joinRoom(
    roomId: string,
    request: Request,
  ): Promise<Response> {
    const body = joinRoomRequestSchema.safeParse(await readJsonBody(request));
    if (!body.success) {
      throw new CustomError(
        400,
        "INVALID_REQUEST",
        "Enter a valid display name.",
      );
    }

    await this.verifyTurnstile(body.data.turnstileToken, request);

    const { snapshot, token } = await this.rooms.join(
      roomId,
      body.data.displayName,
      Date.now(),
      body.data.microphoneAvailable,
    );

    return jsonResponse({ version: 1, snapshot, token }, 200);
  }

  private async verifyTurnstile(token: string, request: Request): Promise<void> {
    let verifier: TurnstileVerifier;
    try {
      verifier = this.turnstile ?? new CloudflareTurnstileVerifier(this.config);
    } catch {
      throw new CustomError(
        503,
        "TURNSTILE_NOT_CONFIGURED",
        "The security check is not configured yet. Please try again later.",
      );
    }
    const verified = await verifier.verify(
      token,
      request.headers.get("CF-Connecting-IP") ?? undefined,
    );
    if (!verified) {
      throw new CustomError(
        403,
        "TURNSTILE_FAILED",
        "The security check could not be verified. Please try again.",
      );
    }
  }

  private async renewSession(
    roomId: string,
    request: Request,
  ): Promise<Response> {
    const token = this.sessions.readToken(request);
    if (!token) {
      throw new CustomError(
        401,
        "SESSION_INVALID",
        "Your room session has ended.",
      );
    }

    const { snapshot, token: renewedToken } = await this.rooms.renew(
      roomId,
      token,
      Date.now(),
    );
    return jsonResponse({ version: 1, snapshot, token: renewedToken }, 200);
  }

  private async leaveRoom(roomId: string, request: Request): Promise<Response> {
    const token = this.sessions.readToken(request);
    if (token) {
      await this.rooms.leave(roomId, token, Date.now());
    }

    return jsonResponse({ version: 1, ok: true }, 200);
  }

  private async initializeDevelopmentRoom(
    request: Request,
    url: URL,
    roomId: string,
  ): Promise<Response> {
    if (request.method !== "POST") {
      throw new CustomError(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
    }
    if (!this.isLocalDevelopment(url)) {
      throw new CustomError(404, "NOT_FOUND", "API route not found.");
    }

    await this.rooms.initializeDevelopmentRoom(roomId);
    return jsonResponse({ version: 1, ok: true, roomId }, 201);
  }

  private isLocalDevelopment(url: URL): boolean {
    return (
      this.config.app.environment === "development" &&
      ["localhost", "127.0.0.1"].includes(url.hostname)
    );
  }
}
