import { CleanupRepository } from "./cleanup-repository";
import { CleanupProviders } from "./cleanup-providers";
import { UploadRepository } from "./upload-repository";
import { signUploadWindow } from "../../services/upload-signer";
import { Playback } from "./playback";
import { RoomUpload } from "./upload";
import { DurableObject } from "cloudflare:workers";
import {
  admissionMetadataSchema,
  type AdmissionMetadata,
  type ErrorCode,
} from "../../../src/shared/contracts/http";
import { ROOM_PROTOCOL } from "../../../src/shared/contracts/realtime";
import { workerDeployment } from "../config/deployment";
import { deleteR2Prefix } from "../../services/r2-storage";
import type { WorkerBindings } from "../../types";
import { errorResponse } from "../server/errors";
import { RoomRepository } from "./repository";
import { RoomLifecycle } from "./lifecycle";
import { RoomCleanup } from "./cleanup";
import { RoomVoice, type VoiceProviders } from "./voice";
import { VoiceRepository } from "./voice-repository";
import Config from "../config";
import { CloudflareRealtimeSfu } from "../../services/realtime-sfu";
import { CloudflareTurnCredentials } from "../../services/turn";

import { RoomSnapshots } from "./snapshots";
import { RoomCommands } from "./commands";
import { RoomChat } from "./chat";
import { RoomMembership } from "./membership";
import { RoomSockets, principalSchema } from "./sockets";
import { RoomAuthorization, type Principal } from "./authorization";
import { authorizeRoomMedia, type MediaGrant } from "./media-authorization";

type AdmissionOutcome = { admission: AdmissionMetadata } | { error: ErrorCode };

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
  private readonly snapshots: RoomSnapshots;
  private readonly commands: RoomCommands;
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
    const signerConfig = () => new Config(env).getR2SignerConfig();
    const tasks = new CleanupRepository(context.storage.sql, randomId);
    this.upload = new RoomUpload(
      new UploadRepository(context.storage.sql, this.repository),
      this.repository,
      tasks,
      settings,
      randomId,
      signerConfig,
    );
    this.playback = new Playback(this.repository, this.upload);
    this.voice = new RoomVoice(
      this.repository,
      this.voiceRepository,
      tasks,
      providers,
      settings.turnTtlSeconds,
      clock,
      randomId,
    );
    this.sockets = new RoomSockets(context);
    const cleanup = new RoomCleanup(
      this.repository,
      tasks,
      new CleanupProviders(deletePrefix, () => providers.sfu()),
      clock,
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
    this.membership = new RoomMembership(
      this.repository,
      settings.maxParticipants,
      graceMs,
      this.upload,
      this.voice,
      this.playback,
    );
    this.snapshots = new RoomSnapshots(
      this.repository,
      this.upload,
      this.playback,
      this.voiceRepository,
    );
    const chat = new RoomChat(
      this.repository,
      settings.chatMaxLength,
      randomId,
    );
    this.lifecycle = new RoomLifecycle(
      context,
      this.repository,
      this.membership,
      this.sockets,
      cleanup,
    );
    this.commands = new RoomCommands({
      clock,
      signUpload: (plan) => signUploadWindow(plan, signerConfig()),
      chat,
      repository: this.repository,
      authorization: this.authorization,
      membership: this.membership,
      playback: this.playback,
      upload: this.upload,
      sockets: this.sockets,
      lifecycle: this.lifecycle,
      voice: this.voice,
    });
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
      payload: this.snapshots.forParticipant(current, member.id),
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
  webSocketMessage(
    socket: WebSocket,
    frame: string | ArrayBuffer,
  ): Promise<void> {
    return this.commands.dispatch(socket, frame);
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
