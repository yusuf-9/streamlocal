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
  constructor(
    private readonly roomId: string,
    private readonly api: RoomsApi,
    private readonly store: RoomStore,
  ) {}

  public connect(): () => void {
    let stopped = false;
    let socket: WebSocket | null = null;
    let retry = 0;
    let retryTimer = 0;
    const state = () => this.store.getState();

    const scheduleRetry = () => {
      retry += 1;
      retryTimer = window.setTimeout(
        () => void connect(),
        Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(retry, 4)),
      );
    };

    const connect = async (): Promise<void> => {
      if (stopped) return;

      try {
        if (retry > 0) {
          const renewed = await this.api.renewRoomSession(this.roomId);
          state().setSnapshot(renewed.snapshot);
        }
        if (stopped) return;

        const socketUrl = new URL(
          `/api/rooms/${this.roomId}/socket`,
          window.location.href,
        );
        socketUrl.protocol =
          window.location.protocol === "https:" ? "wss:" : "ws:";
        socket = new WebSocket(socketUrl);

        socket.onopen = () => {
          retry = 0;
          state().setConnection("Connected");
          socket?.send(
            JSON.stringify(
              clientToServerMessageSchemas.ROOM_RESUME.parse({
                version: PROTOCOL_VERSION,
                type: EVENTS.ROOM_RESUME,
              }),
            ),
          );
        };

        socket.onmessage = (event) => {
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
            state().setSnapshot(message.snapshot);
          } else if (message.type !== EVENTS.ERROR) {
            state().applyParticipant(message.type, message.participant);
          }
        };

        socket.onclose = () => {
          if (stopped) return;
          state().setConnection("Reconnecting…");
          scheduleRetry();
        };

        socket.onerror = () => socket?.close();
      } catch (error) {
        if (
          error instanceof ApiRequestError &&
          SESSION_ENDED_CODES.includes(error.code)
        ) {
          stopped = true;
          state().endSession();
          return;
        }
        if (stopped) return;
        state().setConnection("Reconnecting…");
        scheduleRetry();
      }
    };

    void connect();

    return () => {
      stopped = true;
      window.clearTimeout(retryTimer);
      socket?.close();
    };
  }
}
