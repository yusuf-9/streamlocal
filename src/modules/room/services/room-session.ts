import type { StoreApi } from "zustand/vanilla";
import type {
  AdmissionResponse,
  ErrorCode,
  Result,
} from "@/shared/contracts/http";
import type {
  PlaybackInput,
  ServerMessage,
  VoiceRequest,
} from "@/shared/contracts/realtime";
import type { RoomState } from "../store/room.store";
import { ChatService, type ChatServiceNotice } from "./chat-service";
import {
  RoomConnection,
  type ConnectionNotice,
  type ConnectionState,
} from "./room-connection";
import type { SocketPort } from "./room-socket";

type Cancel = () => void;
type Command = "room.leave" | "room.terminate";

/**
 * Membership and connection notices emitted for React to display. The session
 * never presents toasts or navigates.
 */
export type RoomSessionNotice =
  | { type: "participant.joined"; displayName: string }
  | { type: "participant.left"; displayName: string }
  | {
      type: "host.changed";
      participantId: string | null;
      displayName?: string;
    }
  | ConnectionNotice;

interface RoomSessionOptions {
  origin: string;
  admission: Readonly<AdmissionResponse>;
  graceMs: number;
  requestTimeoutMs: number;
  clock: () => number;
  randomId: () => string;
  later: (callback: () => void, delay: number) => Cancel;
  createSocket: (url: string, protocols: string[]) => SocketPort;
  store: StoreApi<RoomState>;
  chatMaxLength: number;
  clearIdentity: (roomId: string) => void;
  onState: (state: ConnectionState) => void;
  onTerminal: (reason: "EXPIRED" | "TERMINATED") => void;
  onNotice: (notice: RoomSessionNotice) => void;
  onChatNotice: (notice: ChatServiceNotice) => void;
}

/**
 * Owns the admitted participant's room lifecycle. Validated socket events
 * update the scoped store; React supplies presentation callbacks for state,
 * closure reasons and notices. Disposal drops transport without sending leave
 * and without clearing the stored admission.
 */
export class RoomSession {
  private readonly connection: RoomConnection;
  private readonly chat: ChatService;
  private currentState: ConnectionState = "connecting";
  private disposed = false;

  constructor(private readonly options: RoomSessionOptions) {
    this.connection = new RoomConnection({
      origin: options.origin,
      admission: options.admission,
      graceMs: options.graceMs,
      requestTimeoutMs: options.requestTimeoutMs,
      clock: options.clock,
      randomId: options.randomId,
      later: options.later,
      createSocket: options.createSocket,
      deliver: (frame) => this.deliver(frame),
      update: (state) => this.update(state),
      notice: (notice) => this.emitNotice(notice),
    });
    // Chat send, retry and outbox transitions stay scoped to this admitted
    // room. Correlation remains in RoomConnection.
    this.chat = new ChatService({
      store: options.store,
      clock: options.clock,
      randomId: options.randomId,
      maxLength: options.chatMaxLength,
      send: (clientMessageId, body) =>
        this.disposed
          ? Promise.resolve([null, "UNAVAILABLE"])
          : this.connection.sendChat(clientMessageId, body),
      onNotice: (notice) => this.emitChatNotice(notice),
    });
  }

  get state(): ConnectionState {
    return this.currentState;
  }

  /**
   * Starts the admitted identity's socket and reconnect lifecycle. Calling
   * start after disposal has no effect.
   */
  start(): void {
    if (!this.disposed) this.connection.start();
  }

  /**
   * Ends this local scope, detaches callbacks and clears the isolated room
   * projection. The stored admission and server reservation remain so a
   * refresh can rejoin during reconnect grace.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.chat.dispose();
    this.connection.dispose();
    this.options.store.getState().reset();
  }

  /**
   * Sends a participant leave or host termination on the admitted socket.
   *
   * Leave ends this participant's membership. Terminate is host-only and
   * closes the room for everyone. After disposal the command is not sent
   * and the result is UNAVAILABLE. A successful reply is `[true, null]`;
   * expected failures return a stable error code.
   */
  request(command: Command): Promise<Result<true, ErrorCode>> {
    if (this.disposed) return Promise.resolve([null, "UNAVAILABLE"]);
    return this.connection.request(command);
  }

  /**
   * Validates and submits a chat body through ChatService. Retry reuses the
   * original client message id. Correlation stays in RoomConnection.
   * After disposal the message is not sent.
   */
  sendChat(body: string, clientMessageId?: string): void {
    if (this.disposed) return;
    this.chat.send(body, clientMessageId);
  }

  /**
   * Applies a local position report immediately, then sends the playback
   * input on the admitted connection. Position reports stay uncorrelated.
   */
  sendPlayback(input: PlaybackInput): Promise<Result<true, ErrorCode>> {
    if (this.disposed) return Promise.resolve([null, "UNAVAILABLE"]);
    if (input.type === "playback.position") {
      const state = this.options.store.getState();
      if (state.snapshot?.video?.id === input.payload.videoId)
        state.applyPosition({
          status: input.payload.status,
          positionSeconds: input.payload.positionSeconds,
          participantId: state.snapshot.selfParticipantId,
          timestamp: this.options.clock(),
        });
    }
    return this.connection.sendPlayback(input);
  }

  /** Sends an upload operation through the admitted room connection. */
  sendUpload: RoomConnection["sendUpload"] = (request) =>
    this.disposed
      ? Promise.resolve([null, "UNAVAILABLE"])
      : this.connection.sendUpload(request);

  /** Sends voice signaling through the admitted room connection. */
  sendVoice: RoomConnection["sendVoice"] = (request: VoiceRequest) =>
    this.disposed
      ? Promise.resolve([null, "UNAVAILABLE"])
      : this.connection.sendVoice(request);

  /**
   * Records connection state for React. Terminal outcomes notify the UI
   * first so the active room can leave before the projection disappears.
   * Identity is then cleared synchronously, before a leave navigation can
   * unmount the room, and the scoped store is reset last.
   */
  private update(state: ConnectionState): void {
    if (this.disposed) return;
    this.currentState = state;
    this.options.onState(state);
    if (state === "left" || state === "closed" || state === "unavailable") {
      this.options.clearIdentity(this.options.admission.roomId);
      this.options.store.getState().reset();
    }
  }

  private emitNotice(notice: ConnectionNotice): void {
    if (!this.disposed) this.options.onNotice(notice);
  }

  private emitChatNotice(notice: ChatServiceNotice): void {
    if (!this.disposed) this.options.onChatNotice(notice);
  }

  /**
   * Projects one validated frame. Closure reasons are reported separately so
   * React can distinguish expiry from host termination.
   */
  private deliver(frame: ServerMessage): void {
    if (this.disposed) return;
    if (frame.type === "room.closed") {
      this.options.onTerminal(frame.payload.reason);
      return;
    }
    applyRoomFrame(this.options.store.getState(), frame, (notice) =>
      this.options.onNotice(notice),
    );
  }
}

/**
 * Applies one schema-validated server event to the current room projection.
 * Join, leave and host notices use names from the previous projection.
 */
function applyRoomFrame(
  state: RoomState,
  frame: Exclude<ServerMessage, { type: "room.closed" }>,
  onNotice: (notice: RoomSessionNotice) => void,
): void {
  switch (frame.type) {
    case "voice.publisher.available":
    case "voice.publisher.unavailable":
    case "voice.publisher.updated":
      state.applyVoice(
        frame.payload,
        frame.type === "voice.publisher.unavailable",
      );
      return;
    case "participant.playback.updated": {
      const { videoId, ...report } = frame.payload;
      if (state.snapshot?.video?.id === videoId) state.applyPosition(report);
      return;
    }
    case "playback.changed":
    case "playback.updated": {
      const { videoId, ...playback } = frame.payload;
      if (state.snapshot?.video?.id === videoId)
        state.applySnapshot({ ...state.snapshot, playback });
      return;
    }
    case "video.created":
    case "playback.started":
    case "upload.finished":
    case "upload.interrupted":
    case "upload.updated":
      if (
        state.snapshot &&
        (frame.type === "video.created"
          ? !state.snapshot.video
          : state.snapshot.video?.id === frame.payload.video.id)
      )
        state.applySnapshot({
          ...state.snapshot,
          ...frame.payload,
          playback:
            frame.type === "playback.started" || frame.type === "video.created"
              ? frame.payload.playback
              : state.snapshot.playback,
        });
      return;
    case "video.discarded":
      if (state.snapshot?.video?.id === frame.payload.videoId)
        state.applySnapshot({
          ...state.snapshot,
          video: null,
          upload: null,
          playback: frame.payload.playback,
          participantPlaybacks: [],
        });
      return;
    case "room.snapshot":
      state.applySnapshot(frame.payload);
      return;
    case "participant.joined":
      state.applyMembership(frame);
      onNotice({ type: frame.type, displayName: frame.payload.displayName });
      return;
    case "participant.left": {
      const displayName = state.snapshot?.participants.find(
        ({ id }) => id === frame.payload.participantId,
      )?.displayName;
      state.applyMembership(frame);
      if (displayName) onNotice({ type: frame.type, displayName });
      return;
    }
    case "host.changed": {
      const participantId = frame.payload.participantId;
      const displayName = state.snapshot?.participants.find(
        (participant) => participant.id === participantId,
      )?.displayName;
      state.applyMembership(frame);
      onNotice({ type: frame.type, participantId, displayName });
      return;
    }
    case "participant.connected":
    case "participant.disconnected":
      state.applyMembership(frame);
      return;
    case "chat.message":
    case "chat.sent":
      state.applyChatMessage(frame.payload);
      return;
    default:
      return;
  }
}
