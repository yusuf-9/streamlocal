import {
  EVENTS,
  PROTOCOL_VERSION,
  type ServerToClientMessage,
} from "../../../src/shared/ws";
import type SessionService from "../auth";
import CustomError from "../../utility-types/error";
import type ParticipantDirectory from "./directory";
import type RoomMembership from "./membership";
import type RoomAudioSession from "./audio-session";
import type RoomChat from "./chat";
import type RoomVideo from "./video";
import { readSocketParticipantId } from "./attachment";
import type { RoomParticipant } from "./records";
import { parseProtocolMessage } from "./protocol";

const MAX_MESSAGE_BYTES = 16_384;

/** WebSocket upgrade and protocol dispatch for one room. */
export default class RoomSocket {
  constructor(
    private readonly sessions: SessionService,
    private readonly directory: ParticipantDirectory,
    private readonly membership: RoomMembership,
    private readonly audio: RoomAudioSession,
    private readonly chat: RoomChat,
    private readonly video: RoomVideo,
  ) {}

  public async fetch(request: Request): Promise<Response> {
    const token = this.sessions.readSocketToken(request);
    if (!token) {
      return this.jsonError(
        401,
        "SESSION_INVALID",
        "Your room session has ended.",
      );
    }

    let snapshot;
    try {
      snapshot = await this.membership.restore(token, this.directory.clock());
    } catch (error) {
      return this.jsonError(
        error instanceof CustomError ? error.statusCode : 401,
        error instanceof CustomError ? error.code : "SESSION_INVALID",
        error instanceof CustomError
          ? error.detail
          : "Your room session has ended.",
      );
    }

    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return this.jsonError(
        426,
        "UPGRADE_REQUIRED",
        "WebSocket upgrade required.",
      );
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.directory.ctx.acceptWebSocket(server);
    server.serializeAttachment({ participantId: snapshot.selfParticipantId });
    server.send(
      JSON.stringify({
        version: PROTOCOL_VERSION,
        type: EVENTS.ROOM_SNAPSHOT,
        snapshot,
      } satisfies ServerToClientMessage),
    );
    return new Response(null, { status: 101, webSocket: client });
  }

  public async webSocketMessage(
    socket: WebSocket,
    data: string | ArrayBuffer,
  ): Promise<void> {
    const sizeBytes =
      typeof data === "string"
        ? new TextEncoder().encode(data).byteLength
        : data.byteLength;
    if (sizeBytes > MAX_MESSAGE_BYTES) {
      this.sendError(
        socket,
        "MESSAGE_TOO_LARGE",
        "Message exceeds the protocol limit.",
      );
      return;
    }
    if (typeof data !== "string") {
      this.sendError(
        socket,
        "INVALID_MESSAGE",
        "Only text messages are supported.",
      );
      return;
    }

    const parsed = parseProtocolMessage(data);
    if (!parsed.ok) {
      this.sendError(socket, parsed.code, parsed.message);
      return;
    }

    const message = parsed.message;
    switch (message.type) {
      case EVENTS.ROOM_RESUME:
        await this.resume(socket);
        return;
      case EVENTS.AUDIO_MUTE:
        await this.mute(socket, message.muted);
        return;
      case EVENTS.AUDIO_ACTIVITY:
        await this.activity(socket, message.isSpeaking);
        return;
      case EVENTS.CHAT_SEND:
        await this.receiveChat(socket, message.text, message.clientMessageId);
        return;
      case EVENTS.PARTICIPANT_LEAVE:
        await this.leave(socket);
        return;
      case EVENTS.PLAYBACK_PLAY:
        await this.playback(socket, (participant) =>
          this.video.play(participant, this.directory.clock()),
        );
        return;
      case EVENTS.PLAYBACK_PAUSE:
        await this.playback(socket, (participant) =>
          this.video.pause(participant, this.directory.clock()),
        );
        return;
      case EVENTS.PLAYBACK_SEEK:
        await this.playback(socket, (participant) =>
          this.video.seek(
            participant,
            message.positionSeconds,
            this.directory.clock(),
          ),
        );
        return;
      case EVENTS.PLAYBACK_BUFFERING:
        await this.playback(socket, (participant) =>
          this.video.buffering(participant, message.buffering),
        );
        return;
      default: {
        const unreachable: never = message;
        return unreachable;
      }
    }
  }

  public async webSocketClose(socket: WebSocket): Promise<void> {
    const participant = this.directory.socketParticipant(socket);
    const hasOtherSocket = this.directory.ctx
      .getWebSockets()
      .some((connectedSocket) => {
        if (connectedSocket === socket) return false;
        return readSocketParticipantId(connectedSocket) === participant?.id;
      });

    if (participant && participant.presence === "active" && !hasOtherSocket) {
      participant.presence = "reconnecting";
      participant.audioSessionId = null;
      participant.isSpeaking = false;
      participant.reconnectDeadline =
        this.directory.clock() +
        this.directory.config.app.reconnectGraceSeconds * 1000;
      this.directory.writeParticipant(
        participant,
        this.directory.recordCreatedAt(participant.id),
      );
      this.directory.broadcastParticipant(
        EVENTS.PARTICIPANT_UPDATED,
        participant,
      );
      this.video.noteHostDisconnected(participant);
      await this.directory.scheduleAlarm();
    }
    socket.close();
  }

  public async webSocketError(socket: WebSocket): Promise<void> {
    await this.webSocketClose(socket);
  }

  private async resume(socket: WebSocket): Promise<void> {
    const participant = this.directory.socketParticipant(socket);
    if (!participant) return;
    socket.send(
      JSON.stringify({
        version: PROTOCOL_VERSION,
        type: EVENTS.ROOM_SNAPSHOT,
        snapshot: this.directory.snapshot(participant.id),
      } satisfies ServerToClientMessage),
    );
  }

  private async mute(socket: WebSocket, muted: boolean): Promise<void> {
    const participant = this.directory.socketParticipant(socket);
    if (participant?.audioSessionId) {
      await this.audio.updateMicrophoneMuteForParticipant(participant, muted);
      return;
    }
    if (participant) {
      this.sendError(
        socket,
        "AUDIO_NOT_PUBLISHED",
        "Enable your microphone before changing mute state.",
      );
    }
  }

  private async activity(
    socket: WebSocket,
    isSpeaking: boolean,
  ): Promise<void> {
    const participant = this.directory.socketParticipant(socket);
    if (!participant) return;
    await this.audio.updateSpeakingForParticipant(
      participant,
      isSpeaking && !participant.microphoneMuted,
    );
  }

  private async receiveChat(
    socket: WebSocket,
    text: string,
    clientMessageId: string,
  ): Promise<void> {
    const participant = this.directory.socketParticipant(socket);
    if (!participant) return;
    try {
      const message = await this.chat.sendForParticipant(
        participant,
        text,
        clientMessageId,
        this.directory.clock(),
      );
      socket.send(
        JSON.stringify({
          version: PROTOCOL_VERSION,
          type: EVENTS.CHAT_ACK,
          clientMessageId,
          message,
        } satisfies ServerToClientMessage),
      );
    } catch (error) {
      socket.send(
        JSON.stringify({
          version: PROTOCOL_VERSION,
          type: EVENTS.ERROR,
          code: error instanceof CustomError ? error.code : "CHAT_FAILED",
          message:
            error instanceof CustomError
              ? error.detail
              : "Message could not be sent.",
          clientMessageId,
        } satisfies ServerToClientMessage),
      );
    }
  }

  private async leave(socket: WebSocket): Promise<void> {
    const participant = this.directory.socketParticipant(socket);
    if (!participant) return;
    this.directory.departParticipant(participant, this.directory.clock());
    await this.directory.scheduleAlarm();
  }

  private async playback(
    socket: WebSocket,
    operation: (participant: RoomParticipant) => Promise<void>,
  ): Promise<void> {
    const participant = this.directory.socketParticipant(socket);
    if (!participant) return;
    try {
      await operation(participant);
    } catch (error) {
      this.sendError(
        socket,
        error instanceof CustomError ? error.code : "PLAYBACK_FAILED",
        error instanceof CustomError
          ? error.detail
          : "Playback could not be changed.",
      );
    }
  }

  private sendError(socket: WebSocket, code: string, message: string): void {
    socket.send(
      JSON.stringify({
        version: PROTOCOL_VERSION,
        type: EVENTS.ERROR,
        code,
        message,
      } satisfies ServerToClientMessage),
    );
  }

  private jsonError(status: number, code: string, message: string): Response {
    return Response.json(
      { version: 1, error: { code, message } },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
