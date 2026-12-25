import type { Room } from "../../../src/shared/contracts/domain";
import {
  FAILURE_MESSAGES,
  type ErrorCode,
  type FailureReason,
} from "../../../src/shared/contracts/http";
import {
  parseClientFrame,
  type ClientMessage,
  type ServerMessage,
  type PlaybackCommand,
  type VoiceCommand,
} from "../../../src/shared/contracts/realtime";
import type {
  Grants,
  UploadCommand,
} from "../../../src/shared/contracts/upload";
import { errorPayload, ServiceFailure } from "../server/errors";
import type { RoomAuthorization, Principal } from "./authorization";
import type { RoomChat, ChatSendOutcome } from "./chat";
import type { RoomLifecycle } from "./lifecycle";
import type { RoomMembership } from "./membership";
import type { Playback } from "./playback";
import type { RoomRepository, Membership } from "./repository";
import type { RoomSockets } from "./sockets";
import type { RoomUpload, SigningPlan } from "./upload";
import { reportVoiceFailure } from "./voice-errors";
import type { RoomVoice } from "./voice";

interface CommandContext {
  socket: WebSocket;
  identity: Principal;
  room: Room;
  participant: Membership | null;
  now: number;
}

interface CommandServices {
  repository: RoomRepository;
  authorization: RoomAuthorization;
  membership: RoomMembership;
  playback: Playback;
  recordPlaybackStart: (now: number) => void;
  upload: RoomUpload;
  signUpload: (plan: SigningPlan) => Promise<Grants>;
  chat: RoomChat;
  sockets: RoomSockets;
  lifecycle: RoomLifecycle;
  voice: RoomVoice;
  clock: () => number;
}

/**
 * Rejects a client command that has no handler. The `never` parameter turns an
 * unhandled client message into a compile-time error, so an unrecognised host
 * frame can never fall through to room termination.
 */
function unhandledCommand(command: never): never {
  throw new Error(`Unhandled client command: ${String(command)}`);
}

/**
 * Routes commands within a single room. Synchronous mutations and deliveries
 * finish before scheduling. Provider waits never block unrelated commands.
 */
export class RoomCommands {
  constructor(private readonly services: CommandServices) {}

  /**
   * Authorizes the current attachment before parsing any command. Termination
   * owns its cleanup alarm. All other active paths refresh the next deadline.
   */
  async dispatch(
    socket: WebSocket,
    frame: string | ArrayBuffer,
  ): Promise<void> {
    const identity = this.services.sockets.identity(socket);
    if (!identity || socket.readyState !== WebSocket.OPEN) return;
    const now = this.services.clock();
    const room = this.services.lifecycle.activeRoom(now);
    if (!room) {
      if (this.services.sockets.identity(socket))
        this.services.sockets.close(socket, 1008, "Room unavailable");
      return;
    }
    const participant = this.services.repository.findMembership(
      room.id,
      identity.participantId,
    );
    const view = { room, participant };
    if (!this.services.authorization.member(identity, view, now)) {
      this.services.sockets.close(socket, 1008, "Room unavailable");
      await this.services.lifecycle.schedule(room);
      return;
    }

    const parsed = parseClientFrame(frame);
    if (!parsed.ok) {
      this.replyError(socket, "INVALID_INPUT", parsed.requestId);
      return this.services.lifecycle.schedule(room);
    }
    const context = { socket, identity, room, participant, now };
    const message = parsed.message;
    switch (message.type) {
      case "room.leave":
        this.leave(context, message.requestId);
        break;
      case "room.terminate":
        return this.terminate(context, message.requestId);
      case "chat.send":
        this.sendChat(context, message);
        break;
      case "playback.position":
        this.reportPosition(context, message);
        break;
      case "playback.play":
      case "playback.pause":
      case "playback.seek":
      case "playback.end":
        this.controlPlayback(context, message);
        break;
      case "upload.start":
      case "upload.progress":
      case "upload.authorize":
      case "upload.discard":
      case "upload.complete":
        await this.handleUpload(context, message);
        break;
      case "voice.publisher.session.create":
      case "voice.publisher.offer":
      case "voice.publisher.connected":
      case "voice.publisher.session.close":
      case "voice.publisher.mute":
      case "voice.subscriber.session.create":
      case "voice.subscriber.offer.request":
      case "voice.subscriber.answer":
      case "voice.subscriber.connected":
      case "voice.subscriber.session.close":
      case "voice.turn.credentials":
        await this.handleVoice(context, message);
        break;
      default:
        unhandledCommand(message);
    }
    await this.services.lifecycle.schedule(room);
  }

  private leave(
    { socket, identity, room, now }: CommandContext,
    requestId: string,
  ): void {
    let events: ServerMessage[];
    try {
      events = this.services.membership.leave(
        room,
        identity.participantId,
        now,
      );
    } catch (error: unknown) {
      this.failedCommand(socket, requestId, "leave", error);
      return;
    }
    this.services.sockets.send(socket, {
      type: "room.left",
      requestId,
      payload: {},
    });
    this.services.sockets.close(socket, 1000, "Left");
    this.services.sockets.broadcast(events);
  }

  private async terminate(
    context: CommandContext,
    requestId: string,
  ): Promise<void> {
    const { socket, identity, room, now } = context;
    if (!this.services.authorization.host(identity, context, now)) {
      this.replyError(socket, "FORBIDDEN", requestId);
      return this.services.lifecycle.schedule(room);
    }
    try {
      await this.services.lifecycle.terminate(room, now, { socket, requestId });
    } catch (error: unknown) {
      // Alarm failures after a committed closure must still reach the runtime.
      if (!this.currentSocket(socket, identity)) throw error;
      this.failedCommand(socket, requestId, "terminate", error);
    }
  }

  private sendChat(
    { socket, identity, now }: CommandContext,
    message: Extract<ClientMessage, { type: "chat.send" }>,
  ): void {
    const { requestId } = message;
    let outcome: ChatSendOutcome;
    try {
      outcome = this.services.chat.send(
        identity.participantId,
        message.payload,
        now,
      );
    } catch (error: unknown) {
      if (!(error instanceof Error)) console.error("Unexpected chat failure.");
      // Persistence failed before commit, so no acknowledgement or
      // broadcast is produced. The socket remains usable for a retry.
      this.replyError(socket, "UNAVAILABLE", requestId, FAILURE_MESSAGES.chat);
      return;
    }
    const [delivery, error] = outcome;
    if (!delivery) {
      this.replyError(socket, error, requestId);
      return;
    }
    this.services.sockets.send(socket, {
      type: "chat.sent",
      requestId,
      payload: delivery.message,
    });
    if (delivery.isNew)
      this.services.sockets.broadcast(
        [{ type: "chat.message", payload: delivery.message }],
        identity.participantId,
      );
  }

  private reportPosition(
    { socket, identity, room, now }: CommandContext,
    message: Extract<ClientMessage, { type: "playback.position" }>,
  ): void {
    const report = this.services.playback.report(
      room,
      identity.participantId,
      message.payload,
      now,
    );
    if (report)
      this.services.sockets.broadcast(
        [{ type: "participant.playback.updated", payload: report }],
        identity.participantId,
      );
    else this.replyError(socket, "INVALID_INPUT");
  }

  private controlPlayback(
    context: CommandContext,
    message: PlaybackCommand,
  ): void {
    const { identity, socket, now } = context;
    const { requestId } = message;
    if (!this.services.authorization.host(identity, context, now)) {
      this.replyError(socket, "FORBIDDEN", requestId);
      return;
    }
    let payload: ReturnType<Playback["command"]>;
    try {
      payload = this.services.playback.command(message, now);
    } catch (error: unknown) {
      this.failedCommand(socket, requestId, "playback", error);
      return;
    }
    if (!payload) {
      this.replyError(socket, "INVALID_INPUT", requestId);
      return;
    }
    this.services.sockets.send(socket, {
      type: "playback.updated",
      requestId,
      payload: { ...payload, videoId: message.payload.videoId },
    });
    this.services.sockets.broadcast(
      [
        {
          type: "playback.changed",
          payload: { ...payload, videoId: message.payload.videoId },
        },
      ],
      identity.participantId,
    );
  }

  private async handleUpload(
    { socket, identity, room, now }: CommandContext,
    message: UploadCommand,
  ): Promise<void> {
    const { requestId } = message;
    let stage: FailureReason = "upload";
    try {
      const outcome = this.services.upload.handle(
        room,
        identity.participantId,
        message,
        now,
      );
      if (typeof outcome === "string") {
        this.replyError(socket, outcome, requestId);
        return;
      }
      if (outcome.events.some((event) => event.type === "video.discarded"))
        this.services.playback.resetReports();
      const playbackStarted = outcome.events.some(
        (event) => event.type === "playback.started",
      );
      this.services.sockets.broadcast(outcome.events);
      if ("reply" in outcome) {
        this.services.sockets.send(socket, outcome.reply);
        if (playbackStarted) this.services.recordPlaybackStart(now);
        return;
      }
      stage = "uploadSigning";
      const grant = await this.services.signUpload(outcome.plan);
      stage = "upload";
      if (!this.currentSocket(socket, identity)) return;
      if (!this.canDeliverGrant(identity, outcome.plan, grant)) {
        this.replyError(socket, "FORBIDDEN", requestId);
        return;
      }
      this.services.sockets.send(socket, {
        type: "upload.authorized",
        requestId,
        payload: grant,
      });
      if (playbackStarted) this.services.recordPlaybackStart(now);
    } catch (error: unknown) {
      if (this.currentSocket(socket, identity))
        this.replyError(
          socket,
          "UNAVAILABLE",
          requestId,
          FAILURE_MESSAGES[
            error instanceof ServiceFailure ? error.reason : stage
          ],
        );
      if (!(error instanceof Error))
        console.error("Unexpected upload failure.");
    }
  }

  private currentSocket(socket: WebSocket, identity: Principal): boolean {
    return (
      this.services.sockets.identity(socket)?.participantId ===
        identity.participantId && socket.readyState === WebSocket.OPEN
    );
  }

  /**
   * Signing yields to other commands, so read membership, host and upload
   * again before returning credentials to the original connection.
   */
  private canDeliverGrant(
    identity: Principal,
    plan: SigningPlan,
    grant: Grants,
  ): boolean {
    const now = this.services.clock();
    const room = this.services.lifecycle.activeRoom(now);
    if (
      !room ||
      grant.expiresAt <= now ||
      plan.manifest.videoId !== grant.videoId
    )
      return false;
    const upload = this.services.upload.snapshot()?.upload;
    if (upload?.videoId !== grant.videoId) return false;
    const participant = this.services.repository.findMembership(
      room.id,
      identity.participantId,
    );
    return this.services.authorization.canDeliverGrant(
      identity,
      { room, participant },
      upload,
      now,
    );
  }

  private async handleVoice(
    { socket, identity }: CommandContext,
    message: VoiceCommand,
  ): Promise<void> {
    const { requestId } = message;
    const startedAt = this.services.clock();
    const authorized = () => {
      const now = this.services.clock();
      const room = this.services.lifecycle.activeRoom(now);
      if (!room || !this.currentSocket(socket, identity)) return false;
      const participant = this.services.repository.findMembership(
        room.id,
        identity.participantId,
      );
      return this.services.authorization.member(
        identity,
        { room, participant },
        now,
      );
    };
    try {
      const [reply, error] = await this.services.voice.handle(message, {
        participantId: identity.participantId,
        authorized,
        broadcast: (event) =>
          this.services.sockets.broadcast([event], identity.participantId),
      });
      if (!authorized()) return;
      if (reply) this.services.sockets.send(socket, reply);
      else if (
        error === "busy" ||
        error === "missing-session" ||
        error === "pending-track"
      ) {
        const explanation = reportVoiceFailure(
          message,
          this.services.clock() - startedAt,
          { guard: error },
        );
        this.replyError(socket, "UNAVAILABLE", requestId, explanation);
      } else this.replyError(socket, error, requestId);
    } catch (error: unknown) {
      // The provider or persistence operation failed. The browser can
      // replace uncertain negotiation state without losing membership.
      const explanation = reportVoiceFailure(
        message,
        this.services.clock() - startedAt,
        { error },
      );
      if (authorized())
        this.replyError(socket, "UNAVAILABLE", requestId, explanation);
    }
  }

  /**
   * Preserve request correlation for failed mutations without forwarding
   * exception messages or arbitrary thrown values.
   */
  private failedCommand(
    socket: WebSocket,
    requestId: string,
    operation: "playback" | "leave" | "terminate",
    error: unknown,
  ): void {
    if (!(error instanceof Error))
      console.error("Unexpected room command failure.");
    this.replyError(
      socket,
      "UNAVAILABLE",
      requestId,
      FAILURE_MESSAGES[operation],
    );
  }

  private replyError(
    socket: WebSocket,
    code: ErrorCode,
    requestId?: string,
    explanation?: string,
  ): void {
    const message: ServerMessage = {
      type: "error",
      ...(requestId === undefined ? {} : { requestId }),
      payload: explanation
        ? { code, message: explanation }
        : errorPayload(code),
    };
    this.services.sockets.send(socket, message);
  }
}
