import { Playback } from "./playback";
import { RoomUpload } from "./upload";
import { DurableObject } from "cloudflare:workers";
import {
  admissionMetadataSchema,
  type AdmissionMetadata,
  type ErrorCode,
} from "../../../src/shared/contracts/http";
import {
  ROOM_PROTOCOL,
  parseClientFrame,
  type ServerMessage,
} from "../../../src/shared/contracts/realtime";
import { workerDeployment } from "../config/deployment";
import { deleteR2Prefix } from "../../services/r2-storage";
import type { WorkerBindings } from "../../types";
import { errorPayload, errorResponse } from "../server/errors";
import { RoomRepository } from "./repository";
import { RoomLifecycle } from "./lifecycle";
import { RoomCleanup } from "./cleanup";
import { RoomVoice, type VoiceProviders } from "./voice";
import { VoiceRepository } from "./voice-repository";
import Config from "../config";
import { CloudflareRealtimeSfu } from "../../services/realtime-sfu";
import { CloudflareTurnCredentials } from "../../services/turn";

import { RoomChat, type ChatSendOutcome } from "./chat";
import { RoomMembership } from "./membership";
import { RoomSockets, principalSchema } from "./sockets";
import { RoomAuthorization, type Principal } from "./authorization";
import { authorizeRoomMedia, type MediaGrant } from "./media-authorization";

type AdmissionOutcome = { admission: AdmissionMetadata } | { error: ErrorCode };

/**
 * Rejects a client command that has no handler. The `never` parameter turns an
 * unhandled client message into a compile-time error, so an unrecognised host
 * frame can never fall through to room termination.
 */
function unhandledCommand(command: never): never {
  throw new Error(`Unhandled client command: ${String(command)}`);
}

/**
 * Composes a room's admission, persistence and hibernating connections.
 *
 * Membership and realtime changes run synchronously through the first
 * storage await, keeping snapshots and incremental events in commit order.
 */
export class Room extends DurableObject<WorkerBindings> {
  private readonly repository: RoomRepository;
  private readonly authorization: RoomAuthorization;
  private readonly membership: RoomMembership;
  private readonly playback: Playback;
  private readonly upload: RoomUpload;
  private readonly chat: RoomChat;
  private readonly sockets: RoomSockets;
  private readonly lifecycle: RoomLifecycle;
  private readonly voiceRepository: VoiceRepository;
  private readonly voice: RoomVoice;
  private readonly lifetimeMs: number;

  constructor(
    context: DurableObjectState,
    env: WorkerBindings,
    private readonly clock: () => number = Date.now,
    randomId: () => string = () => crypto.randomUUID(),
    deletePrefix: (prefix: string) => Promise<void> = (prefix) =>
      deleteR2Prefix(env.MEDIA, prefix),
    providers: VoiceProviders = {
      sfu: () => new CloudflareRealtimeSfu(new Config(env)),
      turn: () => new CloudflareTurnCredentials(new Config(env)),
    },
  ) {
    super(context, env);
    const { settings } = workerDeployment();
    const graceMs = settings.reconnectGraceSeconds * 1000;
    this.lifetimeMs = settings.roomTtlSeconds * 1000;
    this.repository = new RoomRepository(context.storage);
    this.authorization = new RoomAuthorization(graceMs);
    this.voiceRepository = new VoiceRepository(context.storage);
    this.upload = new RoomUpload(
      context.storage,
      this.repository,
      () => new Config(env),
      randomId,
    );
    this.playback = new Playback(this.repository, this.upload);
    const cleanup = new RoomCleanup(
      context.storage,
      clock,
      randomId,
      deletePrefix,
      () => providers.sfu(),
      (now) => {
        for (const session of this.voiceRepository.snapshot())
          this.voice.retire(session.participantId, now);
      },
      () => this.voice.hasPendingOperations(),
      (videoId) =>
        this.sockets.broadcast([
          { type: "video.discarded", payload: { videoId } },
        ]),
    );
    this.voice = new RoomVoice(
      this.repository,
      this.voiceRepository,
      cleanup,
      providers,
      settings.turnTtlSeconds,
      clock,
      randomId,
    );
    this.membership = new RoomMembership(
      this.repository,
      settings.maxParticipants,
      graceMs,
      (id, now) => {
        this.playback.positions.delete(id);
        return [
          ...this.upload.interrupt(id, now),
          ...this.voice.retire(id, now),
        ];
      },
      (id, now) => this.upload.interrupt(id, now),
      (id, now) => this.playback.adopt(id, now),
    );
    this.chat = new RoomChat(this.repository, settings.chatMaxLength, randomId);
    this.sockets = new RoomSockets(context);
    this.lifecycle = new RoomLifecycle(
      context,
      this.repository,
      this.membership,
      this.sockets,
      cleanup,
    );
  }

  /**
   * Creates a room only through the internal admission RPC addressed by a
   * newly generated UUID. The first reservation and playback commit together.
   */
  async create(
    roomId: string,
    participantId: string,
    displayName: string,
  ): Promise<AdmissionOutcome> {
    const createdAt = this.clock();
    const expiresAt = createdAt + this.lifetimeMs;
    if (
      !this.repository.initialize({
        roomId,
        participantId,
        displayName,
        createdAt,
        expiresAt,
      })
    )
      return { error: "UNAVAILABLE" };
    const room = this.repository.findRoom();
    if (!room) throw new Error("Room creation did not initialize storage.");
    await this.lifecycle.schedule(room);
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
    const now = this.clock();
    const room = this.lifecycle.activeRoom(now);
    if (!room || room.id !== roomId) return { error: "ROOM_UNAVAILABLE" };
    const result = this.membership.admit(room, participantId, displayName, now);
    const [participant, error] = result;
    if (participant)
      this.sockets.broadcast([
        { type: "participant.joined", payload: participant },
      ]);
    await this.lifecycle.schedule(room);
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
    const now = this.clock();
    const room = this.lifecycle.activeRoom(now);
    if (!room) return errorResponse("ROOM_UNAVAILABLE");
    const member = this.repository
      .participants()
      .find(({ id }) => id === identity.participantId);
    if (
      !member ||
      !this.authorization.member(identity, { room, participant: member }, now)
    ) {
      await this.lifecycle.schedule(room);
      return errorResponse("FORBIDDEN");
    }

    const [client, server] = Object.values(new WebSocketPair());
    const events = this.membership.connect(room, member, now);
    const current = this.repository.findRoom();
    if (!current) throw new Error("Room disappeared during upgrade.");
    this.sockets.accept(server, identity);
    this.sockets.send(server, {
      type: "room.snapshot",
      payload: {
        room: current,
        selfParticipantId: member.id,
        participants: this.repository.participants(),
        messages: this.repository.chatMessages(),
        ...(this.upload.snapshot() ?? {
          video: null,
          upload: null,
          playback: this.repository.playback(),
        }),
        participantPlaybacks: [...this.playback.positions.values()],
        voiceSessions: this.voiceRepository.snapshot(),
      },
    });
    this.sockets.broadcast(events, member.id);
    await this.lifecycle.schedule(current);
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
  async webSocketMessage(
    socket: WebSocket,
    frame: string | ArrayBuffer,
  ): Promise<void> {
    const identity = this.sockets.identity(socket);
    if (!identity || socket.readyState !== WebSocket.OPEN) return;
    const now = this.clock();
    const room = this.lifecycle.activeRoom(now);
    if (!room) {
      if (this.sockets.identity(socket))
        this.sockets.close(socket, 1008, "Room unavailable");
      return;
    }
    const participant = this.repository.findMembership(
      room.id,
      identity.participantId,
    );
    const view = { room, participant };
    if (!this.authorization.member(identity, view, now)) {
      this.sockets.close(socket, 1008, "Room unavailable");
      await this.lifecycle.schedule(room);
      return;
    }

    const parsed = parseClientFrame(frame);
    if (!parsed.ok) {
      this.replyError(socket, "INVALID_INPUT", parsed.requestId);
    } else {
      if (parsed.message.type === "playback.position") {
        const report = this.playback.report(
          room,
          identity.participantId,
          parsed.message.payload,
          now,
        );
        if (report)
          this.sockets.broadcast(
            [{ type: "participant.playback.updated", payload: report }],
            identity.participantId,
          );
        else this.replyError(socket, "INVALID_INPUT");
        await this.lifecycle.schedule(room);
        return;
      }
      const { requestId } = parsed.message;
      switch (parsed.message.type) {
        case "room.leave": {
          const events = this.membership.leave(
            room,
            identity.participantId,
            now,
          );
          this.sockets.send(socket, {
            type: "room.left",
            requestId,
            payload: {},
          });
          this.sockets.close(socket, 1000, "Left");
          this.sockets.broadcast(events);
          break;
        }
        case "room.terminate": {
          if (!this.authorization.host(identity, view, now)) {
            this.replyError(socket, "FORBIDDEN", requestId);
            break;
          }
          await this.lifecycle.terminate(room, now, { socket, requestId });
          return;
        }
        case "playback.play":
        case "playback.pause":
        case "playback.seek":
        case "playback.end": {
          if (!this.authorization.host(identity, view, now)) {
            this.replyError(socket, "FORBIDDEN", requestId);
            break;
          }
          const payload = this.playback.command(parsed.message, now);
          if (!payload) {
            this.replyError(socket, "INVALID_INPUT", requestId);
            break;
          }
          this.sockets.send(socket, {
            type: "playback.updated",
            requestId,
            payload,
          });
          this.sockets.broadcast(
            [{ type: "playback.changed", payload }],
            identity.participantId,
          );
          break;
        }
        case "upload.start":
        case "upload.progress":
        case "upload.authorize":
        case "upload.discard":
        case "upload.complete": {
          try {
            const outcome = this.upload.handle(
              room,
              identity.participantId,
              parsed.message,
              now,
            );
            if (typeof outcome === "string") {
              this.replyError(socket, outcome, requestId);
              break;
            }
            if (outcome.events.some((event) => event.type === "playback.reset"))
              this.playback.positions.clear();
            this.sockets.broadcast(outcome.events);
            if (typeof outcome.reply === "function") {
              const reply = await outcome.reply();
              const active = this.lifecycle.activeRoom(this.clock());
              const upload = active && this.upload.snapshot()?.upload;
              if (
                !active ||
                active.hostParticipantId !== identity.participantId ||
                this.sockets.identity(socket)?.participantId !==
                  identity.participantId ||
                reply.type !== "upload.authorized" ||
                upload?.videoId !== reply.payload.videoId ||
                upload.status !== "UPLOADING" ||
                reply.payload.expiresAt <= this.clock()
              ) {
                this.replyError(socket, "FORBIDDEN", requestId);
                break;
              }
              this.sockets.send(socket, reply);
            } else this.sockets.send(socket, outcome.reply);
          } catch (error: unknown) {
            this.replyError(socket, "UNAVAILABLE", requestId);
            if (!(error instanceof Error))
              console.error("Unexpected upload failure.");
          }
          break;
        }
        case "chat.send": {
          let outcome: ChatSendOutcome;
          try {
            outcome = this.chat.send(
              identity.participantId,
              parsed.message.payload,
              now,
            );
          } catch {
            // Persistence failed before commit, so no acknowledgement or
            // broadcast is produced. The socket remains usable for a retry.
            this.replyError(socket, "UNAVAILABLE", requestId);
            break;
          }
          const [delivery, error] = outcome;
          if (!delivery) {
            this.replyError(socket, error, requestId);
            break;
          }
          this.sockets.send(socket, {
            type: "chat.sent",
            requestId,
            payload: delivery.message,
          });
          if (delivery.isNew)
            this.sockets.broadcast(
              [{ type: "chat.message", payload: delivery.message }],
              identity.participantId,
            );
          break;
        }
        case "voice.connect":
        case "voice.publish":
        case "voice.subscribe":
        case "voice.renegotiate":
        case "voice.turn.credentials":
        case "voice.mute":
        case "voice.status": {
          const authorized = () => {
            const current = this.lifecycle.activeRoom(this.clock());
            return Boolean(
              current &&
              this.sockets.identity(socket)?.participantId ===
                identity.participantId &&
              socket.readyState === WebSocket.OPEN,
            );
          };
          try {
            const [reply, error] = await this.voice.handle(parsed.message, {
              participantId: identity.participantId,
              authorized,
              broadcast: (event) =>
                this.sockets.broadcast([event], identity.participantId),
            });
            if (!authorized()) break;
            if (reply) this.sockets.send(socket, reply);
            else this.replyError(socket, error, requestId);
          } catch (error: unknown) {
            // The provider or persistence operation failed. The browser can
            // replace uncertain negotiation state without losing membership.
            if (authorized()) this.replyError(socket, "UNAVAILABLE", requestId);
            if (!(error instanceof Error))
              console.error("Voice command failed with an unexpected value.");
          }
          break;
        }
        default:
          unhandledCommand(parsed.message);
      }
    }
    await this.lifecycle.schedule(room);
  }

  /**
   * Releases the transport attachment and starts grace only if no current
   * connection remains. Replaced sockets have already lost authority.
   */
  async webSocketClose(socket: WebSocket): Promise<void> {
    if (!this.sockets.identity(socket)) return;
    socket.serializeAttachment(null);
    const room = this.lifecycle.activeRoom(this.clock());
    if (room) await this.lifecycle.schedule(room);
  }

  /**
   * Transport errors follow the same grace path as a peer disconnect.
   */
  async webSocketError(socket: WebSocket): Promise<void> {
    await this.webSocketClose(socket);
    this.sockets.close(socket, 1011, "Connection lost");
  }

  /**
   * Delegates the DO alarm to the persistent room lifecycle.
   */
  alarm(): Promise<void> {
    return this.lifecycle.alarm(this.clock());
  }

  private replyError(
    socket: WebSocket,
    code: ErrorCode,
    requestId?: string,
  ): void {
    const message: ServerMessage = {
      type: "error",
      ...(requestId === undefined ? {} : { requestId }),
      payload: errorPayload(code),
    };
    this.sockets.send(socket, message);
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
    const room = this.repository.findRoom();
    const now = this.clock();
    if (
      !room ||
      room.id !== identity.roomId ||
      room.status !== "ACTIVE" ||
      room.expiresAt <= now
    )
      return "ROOM_UNAVAILABLE";
    const participant = this.repository.findMembership(
      room.id,
      identity.participantId,
    );
    if (
      !participant ||
      !this.authorization.member(identity, { room, participant }, now)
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
      this.repository,
      this.authorization,
      principal,
      videoId,
      filename,
      this.clock(),
    );
  }
}
