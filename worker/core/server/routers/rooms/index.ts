import {
  createRoomRequestSchema,
  joinRoomRequestSchema,
  roomIdSchema,
  type RoomStatus,
} from "../../../../../src/shared/rest";
import { z } from "zod";
import type Config from "../../../config";
import SessionService from "../../../auth";
import type RoomService from "../../../rooms/service";
import {
  CloudflareTurnstileVerifier,
  TurnstileUpstreamError,
  type TurnstileVerifier,
} from "../../../../services/turnstile";
import CustomError from "../../../../utility-types/error";
import { jsonResponse, readJsonBody } from "../../../../utils";
import {
  CloudflareTurnCredentials,
  TurnCredentialError,
  type TurnCredentialService,
} from "../../../../services/turn";

function incompleteConfiguration(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message.endsWith("configuration is incomplete.")
  );
}

const ROOM_ID_PATTERN =
  /^\/api\/rooms\/([a-f0-9-]{36})(?:\/(join|session\/renew|leave|socket|chat|audio\/(?:turn|publish|subscribe|answer)))?$/i;
const DEVELOPMENT_ROOM_PATTERN = /^\/api\/_dev\/rooms\/([a-f0-9-]{36})$/i;

export default class RoomRouter {
  constructor(
    private readonly config: Config,
    private readonly sessions: SessionService,
    private readonly rooms: RoomService,
    private readonly turnstile?: TurnstileVerifier,
    private readonly turn?: TurnCredentialService,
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
    if (action === "chat" && request.method === "GET") {
      return this.chatHistory(roomId, request, url);
    }
    if (action === "audio/turn" && request.method === "POST") {
      return this.turnCredentials(roomId, request);
    }
    if (action === "audio/publish" && request.method === "POST")
      return this.publishAudio(roomId, request);
    if (action === "audio/subscribe" && request.method === "POST")
      return this.subscribeAudio(roomId, request);
    if (action === "audio/answer" && request.method === "POST")
      return this.answerAudio(roomId, request);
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

  private async joinRoom(roomId: string, request: Request): Promise<Response> {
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

  private async verifyTurnstile(
    token: string,
    request: Request,
  ): Promise<void> {
    let verifier: TurnstileVerifier;
    try {
      verifier = this.turnstile ?? new CloudflareTurnstileVerifier(this.config);
    } catch (error) {
      if (!incompleteConfiguration(error)) throw error;
      throw new CustomError(
        503,
        "TURNSTILE_NOT_CONFIGURED",
        "The security check is not configured yet. Please try again later.",
      );
    }
    let verified = false;
    try {
      verified = await verifier.verify(
        token,
        request.headers.get("CF-Connecting-IP") ?? undefined,
      );
    } catch (error) {
      if (error instanceof TurnstileUpstreamError) {
        throw new CustomError(
          503,
          "TURNSTILE_UNAVAILABLE",
          "The security check is temporarily unavailable. Please try again.",
        );
      }
      throw error;
    }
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

  private async chatHistory(
    roomId: string,
    request: Request,
    url: URL,
  ): Promise<Response> {
    const token = this.sessions.readToken(request);
    if (!token) {
      throw new CustomError(
        401,
        "SESSION_INVALID",
        "Your room session has ended.",
      );
    }
    const history = await this.rooms.chatHistory(
      roomId,
      token,
      url.searchParams.get("cursor"),
      Date.now(),
    );
    return jsonResponse({ version: 1, ...history }, 200);
  }

  private async leaveRoom(roomId: string, request: Request): Promise<Response> {
    const token = this.sessions.readToken(request);
    if (token) {
      await this.rooms.leave(roomId, token, Date.now());
    }

    return jsonResponse({ version: 1, ok: true }, 200);
  }

  private async turnCredentials(
    roomId: string,
    request: Request,
  ): Promise<Response> {
    const token = this.sessions.readToken(request);
    if (!token)
      throw new CustomError(
        401,
        "SESSION_INVALID",
        "Your room session has ended.",
      );
    const snapshot = await this.rooms.restore(roomId, token, Date.now());
    const ttlSeconds = Math.min(
      3600,
      Math.max(1, Math.floor((snapshot.expiresAt - Date.now()) / 1000)),
    );
    let turn: TurnCredentialService;
    try {
      turn = this.turn ?? new CloudflareTurnCredentials(this.config);
    } catch (error) {
      if (!incompleteConfiguration(error)) throw error;
      throw new CustomError(
        503,
        "VOICE_NOT_CONFIGURED",
        "Voice calling is not configured yet.",
      );
    }
    try {
      return jsonResponse({
        version: 1,
        iceServers: await turn.createCredentials(ttlSeconds),
      });
    } catch (error) {
      console.error(error);
      const status =
        error instanceof TurnCredentialError ? error.upstreamStatus : undefined;
      throw new CustomError(
        502,
        "TURN_UNAVAILABLE",
        status
          ? `Cloudflare TURN rejected the credential request (HTTP ${status}).`
          : "Voice network setup is temporarily unavailable.",
      );
    }
  }

  private async publishAudio(
    roomId: string,
    request: Request,
  ): Promise<Response> {
    const token = this.requireRoomToken(request);
    const body = z
      .object({
        version: z.literal(1),
        mid: z.string().min(1).max(16),
        sessionDescription: z
          .object({
            type: z.literal("offer"),
            sdp: z.string().min(1),
          })
          .strict(),
      })
      .strict()
      .safeParse(await readJsonBody(request, null));
    if (!body.success)
      throw new CustomError(400, "INVALID_REQUEST", "Audio offer is invalid.");
    const result = await this.rooms.publishAudio(
      roomId,
      token,
      body.data.sessionDescription,
      body.data.mid,
      Date.now(),
    );
    return jsonResponse({ version: 1, ...result });
  }

  private async subscribeAudio(
    roomId: string,
    request: Request,
  ): Promise<Response> {
    const token = this.requireRoomToken(request);
    const body = z
      .object({ version: z.literal(1), restart: z.boolean().default(false) })
      .strict()
      .safeParse(await readJsonBody(request));
    if (!body.success)
      throw new CustomError(
        400,
        "INVALID_REQUEST",
        "Audio subscription request is invalid.",
      );
    const result = await this.rooms.subscribeAudio(
      roomId,
      token,
      body.data.restart,
      Date.now(),
    );
    return jsonResponse({ version: 1, ...result });
  }

  private async answerAudio(
    roomId: string,
    request: Request,
  ): Promise<Response> {
    const token = this.requireRoomToken(request);
    const body = z
      .object({
        version: z.literal(1),
        sessionId: z.string().min(1).max(200),
        sessionDescription: z
          .object({
            type: z.literal("answer"),
            sdp: z.string().min(1),
          })
          .strict(),
      })
      .strict()
      .safeParse(await readJsonBody(request, null));
    if (!body.success)
      throw new CustomError(400, "INVALID_REQUEST", "Audio answer is invalid.");
    await this.rooms.answerAudioSubscription(
      roomId,
      token,
      body.data.sessionId,
      body.data.sessionDescription,
      Date.now(),
    );
    return jsonResponse({ version: 1, ok: true });
  }

  private requireRoomToken(request: Request): string {
    const token = this.sessions.readToken(request);
    if (!token)
      throw new CustomError(
        401,
        "SESSION_INVALID",
        "Your room session has ended.",
      );
    return token;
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
