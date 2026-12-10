import { DurableObject } from "cloudflare:workers";
import { SqliteRoomRepository } from "./repository";
import type { Env } from "../types";
import Config from "../config";
import { parseProtocolMessage } from "./protocol";
import { PROTOCOL_VERSION } from "../../src/types/protocol";

const MAX_MESSAGE_BYTES = 16_384;

export class Room extends DurableObject<Env> {
  private readonly config: Config;
  private readonly repository: SqliteRoomRepository;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.config = new Config(env);
    this.repository = new SqliteRoomRepository(ctx.storage.sql);
  }

  async initialize(roomId: string): Promise<void> {
    const createdAt = Date.now();
    const expiresAt = createdAt + this.config.app.roomTtlSeconds * 1000;
    this.repository.initializeRoom(roomId, createdAt, expiresAt);
    await this.ctx.storage.setAlarm(expiresAt);
  }

  async alarm(): Promise<void> {
    const roomId = this.repository.readRoomId();
    if (!roomId) return;
    this.ctx.storage.sql.exec(
      "UPDATE room_data SET status = 'expired' WHERE room_id = ?",
      roomId,
    );
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return Response.json(
        { error: "WebSocket upgrade required." },
        { status: 426 },
      );
    }
    if (!this.repository.readRoomId())
      return Response.json({ error: "Room not found." }, { status: 404 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ protocolVersion: PROTOCOL_VERSION });
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): void {
    const byteLength =
      typeof data === "string"
        ? new TextEncoder().encode(data).byteLength
        : data.byteLength;
    if (byteLength > MAX_MESSAGE_BYTES)
      return this.sendError(
        socket,
        "MESSAGE_TOO_LARGE",
        "Message exceeds the protocol limit.",
      );
    if (typeof data !== "string")
      return this.sendError(
        socket,
        "INVALID_MESSAGE",
        "Only text messages are supported.",
      );
    const parsed = parseProtocolMessage(data);
    if (!parsed.ok) return this.sendError(socket, parsed.code, parsed.message);
    this.sendError(
      socket,
      "NOT_IMPLEMENTED",
      "Room events are introduced in the room feature phase.",
    );
  }

  webSocketClose(socket: WebSocket): void {
    socket.close();
  }
  webSocketError(socket: WebSocket): void {
    socket.close();
  }

  private sendError(socket: WebSocket, code: string, message: string): void {
    socket.send(
      JSON.stringify({
        version: PROTOCOL_VERSION,
        type: "error",
        code,
        message,
      }),
    );
  }
}
