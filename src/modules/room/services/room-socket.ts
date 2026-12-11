import type RoomsApi from "@/common/api/rooms";
import ApiRequestError from "@/common/models/api-error";
import {
  EVENTS,
  PROTOCOL_VERSION,
  clientToServerMessageSchemas,
  serverToClientMessageSchema,
} from "@/shared/ws";
import type { RoomStore } from "../store/room.store";

const RETRY_BASE_MS = 500;
const RETRY_MAX_MS = 10_000;
const SESSION_ENDED_CODES = [
  "SESSION_INVALID",
  "SESSION_EXPIRED",
  "ROOM_EXPIRED",
  "ROOM_NOT_FOUND",
];

/** A missing or finished room must stop reconnects instead of retrying. */
export function roomSessionEnded(code: string): boolean {
  return SESSION_ENDED_CODES.includes(code);
}

/**
 * Authenticated room socket with bounded exponential backoff. It owns
 * reconnection and renews the participant session before reconnecting.
 */
export default class RoomSocketService {
  private stopped = false;
  private socket: WebSocket | null = null;
  private retry = 0;
  private retryTimer = 0;

  constructor(
    private readonly roomId: string,
    private readonly api: RoomsApi,
    private readonly store: RoomStore,
  ) {}

  public connect(): () => void {
    this.stopped = false;
    this.retry = 0;
    void this.open();
    return () => this.disconnect();
  }

  /**
   * Best-effort immediate departure used on page unload. Sends the leave
   * protocol event instead of only dropping the socket so other participants
   * see a leave rather than a reconnect.
   */
  public leave(): void {
    if (this.stopped) return;

    const socket = this.socket;
    this.stop();

    if (socket?.readyState === WebSocket.OPEN) {
      try {
        socket.send(
          JSON.stringify(
            clientToServerMessageSchemas.PARTICIPANT_LEAVE.parse({
              version: PROTOCOL_VERSION,
              type: EVENTS.PARTICIPANT_LEAVE,
            }),
          ),
        );
      } catch {
        // The page is going away; a failed send falls back to the server's
        // unexpected-disconnect grace period.
      }
    }
    socket?.close(1000, "Participant left");
  }

  public disconnect(): void {
    this.stop();
    this.socket?.close();
  }

  public setMicrophoneMuted(muted: boolean): void {
    this.send(
      clientToServerMessageSchemas.AUDIO_MUTE.parse({
        version: PROTOCOL_VERSION,
        type: EVENTS.AUDIO_MUTE,
        muted,
      }),
    );
  }

  public setSpeaking(isSpeaking: boolean): void {
    this.send(
      clientToServerMessageSchemas.AUDIO_ACTIVITY.parse({
        version: PROTOCOL_VERSION,
        type: EVENTS.AUDIO_ACTIVITY,
        isSpeaking,
      }),
    );
  }

  public sendChatMessage(text: string, clientMessageId: string): boolean {
    return this.send(
      clientToServerMessageSchemas.CHAT_SEND.parse({
        version: PROTOCOL_VERSION,
        type: EVENTS.CHAT_SEND,
        text,
        clientMessageId,
      }),
    );
  }

  public playVideo(): void {
    this.send(
      clientToServerMessageSchemas.PLAYBACK_PLAY.parse({
        version: PROTOCOL_VERSION,
        type: EVENTS.PLAYBACK_PLAY,
      }),
    );
  }

  public pauseVideo(): void {
    this.send(
      clientToServerMessageSchemas.PLAYBACK_PAUSE.parse({
        version: PROTOCOL_VERSION,
        type: EVENTS.PLAYBACK_PAUSE,
      }),
    );
  }

  public seekVideo(positionSeconds: number): void {
    this.send(
      clientToServerMessageSchemas.PLAYBACK_SEEK.parse({
        version: PROTOCOL_VERSION,
        type: EVENTS.PLAYBACK_SEEK,
        positionSeconds,
      }),
    );
  }

  public reportBuffering(buffering: boolean): void {
    this.send(
      clientToServerMessageSchemas.PLAYBACK_BUFFERING.parse({
        version: PROTOCOL_VERSION,
        type: EVENTS.PLAYBACK_BUFFERING,
        buffering,
      }),
    );
  }

  private send(message: unknown): boolean {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(message));
    return true;
  }

  private stop(): void {
    this.stopped = true;
    window.clearTimeout(this.retryTimer);
  }

  private state() {
    return this.store.getState();
  }

  private scheduleRetry(): void {
    this.retry += 1;
    this.retryTimer = window.setTimeout(
      () => void this.open(),
      Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(this.retry, 4)),
    );
  }

  private async open(): Promise<void> {
    if (this.stopped) return;

    try {
      if (this.retry > 0) {
        const renewed = await this.api.renewRoomSession(this.roomId);
        this.state().setSnapshot(renewed.snapshot);
      }
      if (this.stopped) return;

      const token = this.api.getRoomToken(this.roomId);
      if (!token) {
        this.stopped = true;
        this.state().endSession();
        return;
      }

      const socketUrl = new URL(
        `/api/rooms/${this.roomId}/socket`,
        window.location.href,
      );
      socketUrl.protocol =
        window.location.protocol === "https:" ? "wss:" : "ws:";
      socketUrl.searchParams.set("access_token", token);
      const socket = new WebSocket(socketUrl);
      this.socket = socket;

      socket.onopen = () => {
        if (this.socket !== socket) return;
        this.retry = 0;
        this.state().setConnection("connected");
        void this.api
          .getChatHistory(this.roomId)
          .then((page) => {
            if (this.socket === socket) {
              this.state().setChatPage(page.messages, page.nextCursor);
            }
          })
          .catch(() => {
            if (this.socket === socket) {
              this.state().setChatHistoryError("HISTORY_UNAVAILABLE");
            }
          });
        socket.send(
          JSON.stringify(
            clientToServerMessageSchemas.ROOM_RESUME.parse({
              version: PROTOCOL_VERSION,
              type: EVENTS.ROOM_RESUME,
            }),
          ),
        );
      };

      socket.onmessage = (event) => {
        if (this.socket !== socket) return;

        let value: unknown;
        try {
          value = JSON.parse(String(event.data)) as unknown;
        } catch {
          return;
        }

        const parsed = serverToClientMessageSchema.safeParse(value);
        if (!parsed.success) return;
        const message = parsed.data;

        if (message.type === EVENTS.ROOM_SNAPSHOT) {
          this.state().setSnapshot(message.snapshot);
        } else if (
          message.type === EVENTS.CHAT_MESSAGE ||
          message.type === EVENTS.CHAT_ACK
        ) {
          this.state().applyChatMessage(
            message.message,
            message.clientMessageId,
          );
        } else if (message.type === EVENTS.ERROR) {
          if (message.clientMessageId) {
            this.state().failChatMessage(message.clientMessageId, message.code);
          } else {
            this.state().setVideoError(message.message);
          }
        } else if (
          message.type === EVENTS.PLAYBACK_CHANGED ||
          message.type === EVENTS.PLAYBACK_WAITING ||
          message.type === EVENTS.PLAYBACK_RESUMED
        ) {
          this.state().applyPlayback({
            videoId: message.videoId,
            playback: message.playback,
            uploadedThroughSeconds: message.uploadedThroughSeconds,
          });
          this.state().setVideoError(null);
        } else if (message.type === EVENTS.UPLOAD_PROGRESS) {
          this.state().applyUploadProgress({
            videoId: message.videoId,
            status: message.status,
            uploadedThroughSeconds: message.uploadedThroughSeconds,
            uploadedSegments: message.uploadedSegments,
            segmentCount: message.segmentCount,
          });
        } else if (message.type === EVENTS.UPLOAD_HOST_DISCONNECTED) {
          this.state().applyHostDisconnected(message.deadlineAt);
        } else {
          this.state().applyParticipant(message.type, message.participant);
        }
      };

      socket.onclose = () => {
        if (this.socket !== socket || this.stopped) return;
        this.state().setConnection("reconnecting");
        this.scheduleRetry();
      };

      socket.onerror = () => socket.close();
    } catch (error) {
      if (error instanceof ApiRequestError && roomSessionEnded(error.code)) {
        this.stopped = true;
        this.api.clearRoomSession(this.roomId);
        this.state().endSession();
        return;
      }
      if (this.stopped) return;
      this.state().setConnection("reconnecting");
      this.scheduleRetry();
    }
  }
}
