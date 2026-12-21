import { DurableObject } from "cloudflare:workers";
import {
  admissionMetadataSchema,
  type AdmissionMetadata,
  type ErrorCode,
} from "../../../src/shared/contracts/http";
import { ROOM_PROTOCOL } from "../../../src/shared/contracts/realtime";
import type { WorkerBindings } from "../../types";
import { errorResponse } from "../server/errors";
import { createRoomServices, type RoomOptions } from "./factory";
import { principalSchema } from "./sockets";
import type { Principal } from "./authorization";
import { authorizeRoomMedia, type MediaGrant } from "./media-authorization";

type AdmissionOutcome = { admission: AdmissionMetadata } | { error: ErrorCode };

/**
 * Composes a room's admission, persistence and hibernating connections.
 *
 * Membership and realtime changes run synchronously through the first
 * storage await, keeping snapshots and incremental events in commit order.
 */
export class Room extends DurableObject<WorkerBindings> {
  private readonly services: ReturnType<typeof createRoomServices>;

  constructor(
    context: DurableObjectState,
    env: WorkerBindings,
    options: RoomOptions = {},
  ) {
    super(context, env);
    this.services = createRoomServices(context, env, options);
  }

  /**
   * Exposes only the active room title to invitation holders.
   */
  async invitation(roomId: string) {
    const room = this.services.repository.findRoom();
    return room?.id === roomId &&
      room.status === "ACTIVE" &&
      room.expiresAt > this.services.clock()
      ? { name: room.name }
      : null;
  }

  /**
   * Creates a room only through the internal admission RPC addressed by a
   * newly generated UUID. The first reservation and playback commit together.
   */
  async create(
    roomId: string,
    participantId: string,
    displayName: string,
    name: string,
  ): Promise<AdmissionOutcome> {
    const createdAt = this.services.clock();
    const expiresAt = createdAt + this.services.lifetimeMs;
    if (
      !this.services.repository.initialize({
        roomId,
        participantId,
        displayName,
        name,
        createdAt,
        expiresAt,
      })
    )
      return { error: "UNAVAILABLE" };
    const room = this.services.repository.findRoom();
    if (!room) throw new Error("Room creation did not initialize storage.");
    await this.services.lifecycle.schedule(room);
    return {
      admission: admissionMetadataSchema.parse({
        roomId,
        participantId,
        createdAt,
        expiresAt,
        isHost: true,
      }),
    };
  }

  /**
   * Admits a new reservation after the edge verifies Turnstile. A missing
   * lookup stays read-only and expired reservations cannot consume capacity.
   */
  async join(
    roomId: string,
    participantId: string,
    displayName: string,
  ): Promise<AdmissionOutcome> {
    const now = this.services.clock();
    const room = this.services.lifecycle.activeRoom(now);
    if (!room || room.id !== roomId) return { error: "ROOM_UNAVAILABLE" };
    const result = this.services.membership.admit(
      room,
      participantId,
      displayName,
      now,
    );
    const [participant, error] = result;
    if (participant)
      this.services.sockets.broadcast([
        { type: "participant.joined", payload: participant },
      ]);
    await this.services.lifecycle.schedule(room);
    if (!participant) return { error };
    return {
      admission: {
        roomId,
        participantId,
        createdAt: room.createdAt,
        expiresAt: room.expiresAt,
        isHost: false,
      },
    };
  }

  /**
   * Accepts only the edge's verified internal upgrade. Presence changes
   * commit before acceptance and the new connection's first frame is a
   * snapshot of that commit. Existing peers receive its incremental events.
   */
  async fetch(request: Request): Promise<Response> {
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
    const now = this.services.clock();
    const room = this.services.lifecycle.activeRoom(now);
    if (!room) return errorResponse("ROOM_UNAVAILABLE");
    const member = this.services.repository
      .participants()
      .find(({ id }) => id === identity.participantId);
    if (
      !member ||
      !this.services.authorization.member(
        identity,
        { room, participant: member },
        now,
      )
    ) {
      await this.services.lifecycle.schedule(room);
      return errorResponse("FORBIDDEN");
    }

    const [client, server] = Object.values(new WebSocketPair());
    const events = this.services.membership.connect(room, member, now);
    const current = this.services.repository.findRoom();
    if (!current) throw new Error("Room disappeared during upgrade.");
    this.services.sockets.accept(server, identity);
    this.services.sockets.send(server, {
      type: "room.snapshot",
      payload: this.services.snapshots.forParticipant(current, member.id),
    });
    this.services.sockets.broadcast(events, member.id);
    await this.services.lifecycle.schedule(current);
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { "Sec-WebSocket-Protocol": ROOM_PROTOCOL },
    });
  }

  /**
   * Dispatches validated frames in arrival order. Current socket identity and
   * room authorization are checked even though the upgrade was authenticated.
   */
  webSocketMessage(
    socket: WebSocket,
    frame: string | ArrayBuffer,
  ): Promise<void> {
    return this.services.commands.dispatch(socket, frame);
  }

  /**
   * Releases the transport attachment and starts grace only if no current
   * connection remains. Replaced sockets have already lost authority.
   */
  async webSocketClose(socket: WebSocket): Promise<void> {
    if (!this.services.sockets.identity(socket)) return;
    socket.serializeAttachment(null);
    const room = this.services.lifecycle.activeRoom(this.services.clock());
    if (room) await this.services.lifecycle.schedule(room);
  }

  /**
   * Transport errors follow the same grace path as a peer disconnect.
   */
  async webSocketError(socket: WebSocket): Promise<void> {
    await this.webSocketClose(socket);
    this.services.sockets.close(socket, 1011, "Connection lost");
  }

  /**
   * Delegates the DO alarm to the persistent room lifecycle.
   */
  alarm(): Promise<void> {
    return this.services.lifecycle.alarm(this.services.clock());
  }

  /**
   * Reports whether a verified principal still has authorized room
   * membership without reconciling or scheduling alarms. A stored token
   * cannot restore a departed or expired identity.
   */
  checkMembership(principal: Principal): ErrorCode | null {
    const parsed = principalSchema.safeParse(principal);
    if (!parsed.success) return "FORBIDDEN";
    const identity = parsed.data;
    const room = this.services.repository.findRoom();
    const now = this.services.clock();
    if (
      !room ||
      room.id !== identity.roomId ||
      room.status !== "ACTIVE" ||
      room.expiresAt <= now
    )
      return "ROOM_UNAVAILABLE";
    const participant = this.services.repository.findMembership(
      room.id,
      identity.participantId,
    );
    if (
      !participant ||
      !this.services.authorization.member(identity, { room, participant }, now)
    )
      return "FORBIDDEN";
    return null;
  }

  /**
   * Grants access to a currently published media object for a verified room
   * member. The edge signs the derived key after this authorization check.
   */
  authorizeMedia(
    principal: Principal,
    videoId: string,
    filename: string,
  ): MediaGrant | null {
    return authorizeRoomMedia(
      this.services.repository,
      this.services.authorization,
      principal,
      videoId,
      filename,
      this.services.clock(),
    );
  }
}
