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
];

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
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(
      JSON.stringify({
        version: PROTOCOL_VERSION,
        type: EVENTS.AUDIO_MUTE,
        muted,
      }),
    );
  }

  public setSpeaking(isSpeaking: boolean): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(
      JSON.stringify({
        version: PROTOCOL_VERSION,
        type: EVENTS.AUDIO_ACTIVITY,
        isSpeaking,
      }),
    );
  }

  public sendChatMessage(text: string, clientMessageId: string): boolean {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(
      JSON.stringify({
        version: PROTOCOL_VERSION,
        type: EVENTS.CHAT_SEND,
        text,
        clientMessageId,
      }),
    );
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
        this.state().setConnection("Connected");
        void this.api
          .getChatHistory(this.roomId)
          .then((page) => {
            if (this.socket === socket) {
              this.state().setChatPage(page.messages, page.nextCursor);
            }
          })
          .catch(() => undefined);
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
          if (message.clientMessageId)
            this.state().failChatMessage(
              message.clientMessageId,
              message.message,
            );
        } else {
          this.state().applyParticipant(message.type, message.participant);
        }
      };

      socket.onclose = () => {
        if (this.socket !== socket || this.stopped) return;
        this.state().setConnection("Reconnecting…");
        this.scheduleRetry();
      };

      socket.onerror = () => socket.close();
    } catch (error) {
      if (
        error instanceof ApiRequestError &&
        SESSION_ENDED_CODES.includes(error.code)
      ) {
        this.stopped = true;
        this.api.clearRoomSession(this.roomId);
        this.state().endSession();
        return;
      }
      if (this.stopped) return;
      this.state().setConnection("Reconnecting…");
      this.scheduleRetry();
    }
  }
}
