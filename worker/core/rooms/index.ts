import { DurableObject } from "cloudflare:workers";
import { z } from "zod";
import { uuidSchema } from "../../../src/shared/contracts/domain";
import {
  ROOM_PROTOCOL,
  parseClientFrame,
  type ServerMessage,
} from "../../../src/shared/contracts/realtime";
import { parseSettings } from "../../../src/shared/config/settings";
import { MEDIA_FILE_PATTERN, objectKey } from "../../../src/shared/media/names";
import type { WorkerBindings } from "../../types";
import { errorPayload, errorResponse } from "../server/errors";
import { RoomRepository } from "./repository";
import {
  RoomAuthorization,
  type AuthorizationView,
  type Principal,
} from "./authorization";

const principalSchema = z.strictObject({
  roomId: uuidSchema,
  participantId: uuidSchema,
});

export interface MediaGrant {
  readonly key: string;
  readonly expiresAt: number;
}

/**
 * Composes a room's SQLite repository and access policy in the Durable Object.
 *
 * M0 verifies attachment identity without activating membership. M1 supplies
 * the snapshot, connection state transitions and lifecycle handlers.
 */
export class Room extends DurableObject<WorkerBindings> {
  private readonly repository: RoomRepository;
  private readonly authorization: RoomAuthorization;

  constructor(
    context: DurableObjectState,
    env: WorkerBindings,
    private readonly clock: () => number = Date.now,
  ) {
    super(context, env);
    this.repository = new RoomRepository(context.storage);
    this.authorization = new RoomAuthorization(
      parseSettings(env).reconnectGraceSeconds * 1000,
    );
  }

  async fetch(request: Request): Promise<Response> {
    // The Worker constructs this request after verifying the browser token.
    const principal = principalSchema.safeParse({
      roomId: request.headers.get("X-Room-Id"),
      participantId: request.headers.get("X-Room-Participant"),
    });
    if (
      !principal.success ||
      request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
    )
      return errorResponse("UNAUTHORIZED");
    const identity = principal.data;
    const view = this.accessView(identity);
    if (!view.room) return errorResponse("ROOM_UNAVAILABLE");
    if (!this.authorization.member(identity, view, this.clock()))
      return errorResponse("FORBIDDEN");

    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(identity);
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { "Sec-WebSocket-Protocol": ROOM_PROTOCOL },
    });
  }

  webSocketMessage(socket: WebSocket, frame: string | ArrayBuffer): void {
    const identity = principalSchema.safeParse(socket.deserializeAttachment());
    if (
      !identity.success ||
      !this.authorization.member(
        identity.data,
        this.accessView(identity.data),
        this.clock(),
      )
    ) {
      socket.close(1008, "Room unavailable");
      return;
    }
    const parsed = parseClientFrame(frame);
    const requestId = parsed.ok ? parsed.message.requestId : parsed.requestId;
    const message = {
      type: "error",
      ...(requestId === undefined ? {} : { requestId }),
      payload: errorPayload(parsed.ok ? "UNAVAILABLE" : "INVALID_INPUT"),
    } satisfies ServerMessage;
    socket.send(JSON.stringify(message));
  }

  authorizeMedia(
    principal: Principal,
    videoId: string,
    filename: string,
  ): MediaGrant | null {
    const view = this.accessView(principal);
    if (!view.room || !this.authorization.member(principal, view, this.clock()))
      return null;
    if (filename !== "playlist.m3u8" && !MEDIA_FILE_PATTERN.test(filename))
      return null;

    const media = this.repository.findMedia(principal.roomId, videoId);
    if (
      !media ||
      media.status === "DISCARDING" ||
      media.availability === "UNAVAILABLE"
    )
      return null;
    if (filename === "captions.vtt" && !media.hasSubtitles) return null;
    if (filename.startsWith("seg_")) {
      const index = Number(filename.slice(4, -4));
      if (
        !Number.isSafeInteger(index) ||
        index >= media.uploadedSegments ||
        filename !== `seg_${String(index).padStart(3, "0")}.m4s`
      )
        return null;
    }
    return {
      key: objectKey(principal.roomId, videoId, filename),
      expiresAt: view.room.expiresAt,
    };
  }

  private accessView(principal: Principal): AuthorizationView {
    return {
      room: this.repository.findRoom(),
      participant: this.repository.findMembership(
        principal.roomId,
        principal.participantId,
      ),
    };
  }
}
