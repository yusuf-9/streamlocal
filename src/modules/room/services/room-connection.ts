import {
  localFailure,
  socketExplanation,
  socketFailure,
} from "./socket-failure";
import { reportError } from "@/common/services/error-reporting";
import {
  uploadResponses,
  type UploadReply,
  type UploadRequest,
} from "@/shared/contracts/upload";
import type { ChatMessage } from "@/shared/contracts/domain";
import type {
  AdmissionResponse,
  ErrorCode,
  Result,
} from "@/shared/contracts/http";
import {
  type ClientMessage,
  type PlaybackCommand,
  type PlaybackInput,
  type ServerMessage,
  type VoiceReply,
  type VoiceRequest,
} from "@/shared/contracts/realtime";
import { openRoomSocket, type SocketPort } from "./room-socket";

function sendFailure(error: unknown) {
  return localFailure(
    error instanceof DOMException && error.name === "InvalidStateError"
      ? "disconnected"
      : "send",
  );
}
type Cancel = () => void;
type Command = "room.leave" | "room.terminate";
type CommandResult = Result<true, ErrorCode>;
type ChatResult = Result<ChatMessage, ErrorCode>;
type UploadResult = Result<UploadReply, ErrorCode>;
type VoiceResult = Result<VoiceReply, ErrorCode>;
const voiceResponse: Record<VoiceRequest["type"], VoiceReply["type"]> = {
  "voice.publisher.session.create": "voice.publisher.session.created",
  "voice.publisher.offer": "voice.publisher.answer",
  "voice.publisher.connected": "voice.publisher.connected.ack",
  "voice.publisher.session.close": "voice.publisher.session.closed",
  "voice.publisher.mute": "voice.publisher.mute.updated",
  "voice.subscriber.session.create": "voice.subscriber.session.created",
  "voice.subscriber.offer.request": "voice.subscriber.offer",
  "voice.subscriber.answer": "voice.subscriber.answer.accepted",
  "voice.subscriber.connected": "voice.subscriber.connected.ack",
  "voice.subscriber.session.close": "voice.subscriber.session.closed",
  "voice.turn.credentials": "voice.turn.credentials.issued",
};
export type ConnectionState =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "unavailable"
  | "left"
  | "closed";

export type ConnectionNotice =
  | {
      type: "server-error";
      code: ErrorCode;
      detail?: string;
      reference?: string;
    }
  | { type: "unavailable"; reference?: string }
  | { type: "protocol-error" };

interface Dependencies {
  origin: string;
  admission: Readonly<AdmissionResponse>;
  graceMs: number;
  requestTimeoutMs: number;
  clock: () => number;
  randomId: () => string;
  later: (callback: () => void, delay: number) => Cancel;
  createSocket: (url: string, protocols: string[]) => SocketPort;
  deliver: (frame: ServerMessage) => void;
  update: (state: ConnectionState) => void;
  notice?: (notice: ConnectionNotice) => void;
}

interface Attempt {
  socket: SocketPort;
  ready: boolean;
  release: Cancel;
  cancelDeadline: Cancel;
  leaveIds: Set<string>;
}

interface Pending {
  command: Command | PlaybackCommand["type"];
  finish: (result: CommandResult) => void;
}

interface PendingChat {
  finish: (result: ChatResult) => void;
}

const RETRY_DELAY_MS = 1_000;
const OUTSTANDING_LIMIT = 16;

/**
 * Owns one socket at a time for the running participant. A pending attempt
 * stays active until it receives an authoritative first snapshot or closes;
 * retries begin one second after closure or failure, within the overall
 * admission and grace deadline. Disconnects reject pending commands, retain
 * the existing token and never replay work.
 */
export class RoomConnection {
  private active: Attempt | null = null;
  private retry: Cancel | null = null;
  private pending = new Map<string, Pending>();
  private chats = new Map<string, PendingChat>();
  private uploads = new Map<
    string,
    { expected: UploadReply["type"]; finish: (result: UploadResult) => void }
  >();
  private voices = new Map<
    string,
    {
      expected: VoiceReply["type"];
      finish: (result: VoiceResult) => void;
    }
  >();
  private deadline = 0;
  private running = false;
  private lossLogged = false;
  private openFailureLogged = false;

  constructor(private readonly dependencies: Dependencies) {}

  /**
   * Starts an initial connection using the existing admission. Calling start
   * again while running has no effect.
   */
  start(): void {
    if (this.running) return;
    this.running = true;
    const { admission, clock, graceMs, update } = this.dependencies;
    this.deadline = Math.min(admission.expiresAt, clock() + graceMs);
    update("connecting");
    this.connect();
  }

  /**
   * Detaches listeners and settles requests when the room scope ends. Closing
   * the transport here leaves the server reservation in reconnect grace.
   */
  dispose(): void {
    this.running = false;
    this.retry?.();
    this.retry = null;
    this.releaseAttempt();
  }

  /**
   * Position reports are ephemeral and uncorrelated. Never queue one for
   * reconnect or consume a pending command slot.
   */
  sendPlayback(input: PlaybackInput): Promise<CommandResult> {
    if (input.type !== "playback.position") return this.request(input);
    const attempt = this.active;
    if (!attempt?.ready) return Promise.resolve(localFailure("disconnected"));
    try {
      attempt.socket.send(JSON.stringify(input));
      return Promise.resolve([true, null]);
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === "InvalidStateError")
        this.lost(attempt);
      else console.error("Playback report failed.");
      return Promise.resolve(sendFailure(error));
    }
  }

  /**
   * Binds host commands to their acknowledgements using the same bounded
   * pending request queue as room lifecycle operations.
   */
  request(
    input: Command | Omit<PlaybackCommand, "requestId">,
  ): Promise<CommandResult> {
    const attempt = this.active;
    if (
      !attempt?.ready ||
      this.pending.size +
        this.chats.size +
        this.voices.size +
        this.uploads.size >=
        OUTSTANDING_LIMIT
    )
      return Promise.resolve(
        localFailure(attempt?.ready ? "busy" : "disconnected"),
      );
    const { randomId, later, requestTimeoutMs } = this.dependencies;
    const requestId = randomId();
    if (
      this.pending.has(requestId) ||
      this.chats.has(requestId) ||
      this.voices.has(requestId) ||
      this.uploads.has(requestId) ||
      attempt.leaveIds.has(requestId)
    )
      return Promise.resolve(localFailure("duplicate"));
    const command = typeof input === "string" ? input : input.type;
    const message: ClientMessage =
      typeof input !== "string"
        ? { ...input, requestId }
        : command === "room.leave"
          ? { type: "room.leave", requestId, payload: {} }
          : { type: "room.terminate", requestId, payload: {} };
    return new Promise((resolve) => {
      const cancel = later(
        () => this.pending.get(requestId)?.finish(localFailure("timeout")),
        requestTimeoutMs,
      );
      const finish = (result: CommandResult) => {
        cancel();
        this.pending.delete(requestId);
        resolve(result);
      };
      this.pending.set(requestId, { command, finish });
      if (command === "room.leave" && !this.rememberLeave(attempt, requestId)) {
        finish(localFailure("busy"));
        return;
      }
      const frame = JSON.stringify(message);
      try {
        attempt.socket.send(frame);
      } catch (error: unknown) {
        if (command === "room.leave") attempt.leaveIds.delete(requestId);
        finish(sendFailure(error));
        if (error instanceof DOMException && error.name === "InvalidStateError")
          this.lost(attempt);
        else {
          console.error("Room command could not be sent.");
          this.finish("unavailable");
        }
      }
    });
  }

  /**
   * Submits one chat message on the established socket and resolves with the
   * persisted message only after the server acknowledges it. A rejection is a
   * safe failure: the caller may retry with the same client message id, and a
   * late acknowledgement is still projected as authoritative history.
   */
  sendChat(clientMessageId: string, body: string): Promise<ChatResult> {
    const attempt = this.active;
    if (
      !attempt?.ready ||
      this.pending.size +
        this.chats.size +
        this.voices.size +
        this.uploads.size >=
        OUTSTANDING_LIMIT
    )
      return Promise.resolve(
        localFailure(attempt?.ready ? "busy" : "disconnected"),
      );
    const { randomId, later, requestTimeoutMs } = this.dependencies;
    const requestId = randomId();
    if (
      this.pending.has(requestId) ||
      this.chats.has(requestId) ||
      this.voices.has(requestId) ||
      this.uploads.has(requestId) ||
      attempt.leaveIds.has(requestId)
    )
      return Promise.resolve(localFailure("duplicate"));
    const message: ClientMessage = {
      type: "chat.send",
      requestId,
      payload: { clientMessageId, body },
    };
    return new Promise((resolve) => {
      const cancel = later(
        () => this.chats.get(requestId)?.finish(localFailure("timeout")),
        requestTimeoutMs,
      );
      const finish = (result: ChatResult) => {
        cancel();
        this.chats.delete(requestId);
        resolve(result);
      };
      this.chats.set(requestId, { finish });
      try {
        attempt.socket.send(JSON.stringify(message));
      } catch (error: unknown) {
        finish(sendFailure(error));
        if (error instanceof DOMException && error.name === "InvalidStateError")
          this.lost(attempt);
        else {
          console.error("Chat request could not be sent.");
          this.finish("unavailable");
        }
      }
    });
  }

  /**
   * Sends a voice command over this exact ready socket. Voice timeouts and
   * signaling failures settle locally without replaying ambiguous mutations.
   */
  sendVoice(request: VoiceRequest): Promise<VoiceResult> {
    const attempt = this.active;
    if (
      !attempt?.ready ||
      this.pending.size +
        this.chats.size +
        this.voices.size +
        this.uploads.size >=
        OUTSTANDING_LIMIT
    )
      return Promise.resolve(
        localFailure(attempt?.ready ? "busy" : "disconnected"),
      );
    const { randomId, later, requestTimeoutMs } = this.dependencies;
    const requestId = randomId();
    if (
      this.pending.has(requestId) ||
      this.chats.has(requestId) ||
      this.voices.has(requestId) ||
      this.uploads.has(requestId) ||
      attempt.leaveIds.has(requestId)
    )
      return Promise.resolve(localFailure("duplicate"));
    const message: ClientMessage = { ...request, requestId };
    return new Promise((resolve) => {
      const cancel = later(
        () => this.voices.get(requestId)?.finish(localFailure("timeout")),
        requestTimeoutMs,
      );
      const finish = (result: VoiceResult) => {
        cancel();
        this.voices.delete(requestId);
        resolve(result);
      };
      this.voices.set(requestId, {
        expected: voiceResponse[request.type],
        finish,
      });
      try {
        attempt.socket.send(JSON.stringify(message));
      } catch (error: unknown) {
        finish(sendFailure(error));
        if (error instanceof DOMException && error.name === "InvalidStateError")
          this.lost(attempt);
        else {
          console.error("Voice request could not be sent.");
          this.finish("unavailable");
        }
      }
    });
  }

  /**
   * Correlates a single upload request. Lost acknowledgements are reconciled
   * by the owner against the next authoritative video snapshot.
   */
  sendUpload(request: UploadRequest): Promise<UploadResult> {
    const attempt = this.active;
    if (
      !attempt?.ready ||
      this.pending.size +
        this.chats.size +
        this.voices.size +
        this.uploads.size >=
        OUTSTANDING_LIMIT
    )
      return Promise.resolve(
        localFailure(attempt?.ready ? "busy" : "disconnected"),
      );
    const { randomId, later, requestTimeoutMs } = this.dependencies;
    const requestId = randomId();
    if (
      this.pending.has(requestId) ||
      this.chats.has(requestId) ||
      this.voices.has(requestId) ||
      this.uploads.has(requestId) ||
      attempt.leaveIds.has(requestId)
    )
      return Promise.resolve(localFailure("duplicate"));
    const message: ClientMessage = { ...request, requestId };
    return new Promise((resolve) => {
      const cancel = later(
        () => this.uploads.get(requestId)?.finish(localFailure("timeout")),
        requestTimeoutMs,
      );
      const finish = (result: UploadResult) => {
        cancel();
        this.uploads.delete(requestId);
        resolve(result);
      };
      this.uploads.set(requestId, {
        expected: uploadResponses[request.type],
        finish,
      });
      try {
        attempt.socket.send(JSON.stringify(message));
      } catch (error: unknown) {
        finish(sendFailure(error));
        if (error instanceof DOMException && error.name === "InvalidStateError")
          this.lost(attempt);
        else console.warn("Upload request could not be sent.");
      }
    });
  }

  /**
   * Keeps an attempt open until it connects or settles with a close/error.
   * The overall admission and grace deadline still bounds a pending attempt;
   * retry timing is independent of request correlation.
   */
  private connect(): void {
    if (!this.running) return;
    const { admission, clock, later, origin, createSocket } = this.dependencies;
    const remaining = this.deadline - clock();
    if (remaining <= 0) {
      this.connectionTimedOut();
      return;
    }

    let handle: ReturnType<typeof openRoomSocket>;
    try {
      handle = openRoomSocket({
        origin,
        roomId: admission.roomId,
        token: admission.token,
        createSocket,
        deliver: (frame) => this.receive(attempt, frame),
        invalid: () => {
          console.error("Invalid room message received.");
          this.dependencies.notice?.({ type: "protocol-error" });
          this.lost(attempt);
        },
      });
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === "NetworkError") {
        if (!this.openFailureLogged) {
          console.warn("Room connection could not be opened. Retrying.");
          this.openFailureLogged = true;
        }
        this.dependencies.update("reconnecting");
        this.retry = later(
          () => this.connect(),
          Math.min(RETRY_DELAY_MS, remaining),
        );
      } else {
        const reference = reportError("socket", error);
        console.error("Room connection could not be opened.");
        this.failUnavailable(reference);
      }
      return;
    }

    const close = (event: CloseEvent) => {
      if (this.active !== attempt) return;
      if (
        event.code === 1000 &&
        event.reason === "Left" &&
        attempt.leaveIds.size > 0
      ) {
        for (const id of attempt.leaveIds)
          this.pending.get(id)?.finish([true, null]);
        this.finish("left");
      } else if (event.code === 1008) {
        console.warn("Room connection was rejected.", event.code);
        this.finish("unavailable");
      } else {
        console.warn("Room connection closed.", event.code);
        this.lost(attempt);
      }
    };
    const socketError = () => console.error("Room socket error.");
    const attempt: Attempt = {
      socket: handle.socket,
      ready: false,
      leaveIds: new Set(),
      cancelDeadline: later(() => this.lost(attempt), remaining),
      release: () => {
        handle.socket.removeEventListener("close", close);
        handle.socket.removeEventListener("error", socketError);
        handle.dispose();
      },
    };
    this.active = attempt;
    handle.socket.addEventListener("close", close);
    handle.socket.addEventListener("error", socketError);
  }

  /**
   * Gates incremental events on a snapshot for this exact room and identity.
   * Explicit closure and a confirmed leave retire the whole connection.
   */
  private receive(attempt: Attempt, frame: ServerMessage): void {
    if (this.active !== attempt) return;
    const { admission, deliver, update } = this.dependencies;
    if (!attempt.ready) {
      if (
        frame.type !== "room.snapshot" ||
        frame.payload.room.id !== admission.roomId ||
        frame.payload.selfParticipantId !== admission.participantId
      ) {
        console.error("Invalid room snapshot received.");
        this.dependencies.notice?.({ type: "protocol-error" });
        this.lost(attempt);
        return;
      }
      attempt.ready = true;
      attempt.cancelDeadline();
      this.lossLogged = false;
      this.openFailureLogged = false;
      deliver(frame);
      update("connected");
      return;
    }
    if (frame.type === "room.snapshot") return;
    if (frame.type === "room.closed") {
      deliver(frame);
      this.finish("closed");
      return;
    }
    if (frame.type === "error" && frame.requestId === undefined) {
      const reference = reportError("socket", frame.payload);
      console.warn(
        "Room server reported an uncorrelated error.",
        frame.payload.code,
      );
      this.dependencies.notice?.({
        type: "server-error",
        code: frame.payload.code,
        detail: socketExplanation(frame.payload.code, frame.payload.message),
        ...(reference ? { reference } : {}),
      });
      return;
    }
    if ("requestId" in frame && frame.requestId !== undefined) {
      this.reply(attempt, frame);
      return;
    }
    deliver(frame);
  }

  /**
   * Correlates responses with their original command. Late chat and leave
   * acknowledgements can still settle room state after a request timeout.
   */
  private reply(
    attempt: Attempt,
    frame: Extract<ServerMessage, { requestId?: string }>,
  ): void {
    const id = frame.requestId;
    if (!id) return;
    const pending = this.pending.get(id);
    switch (frame.type) {
      case "playback.updated":
        if (pending?.command.startsWith("playback.")) {
          this.dependencies.deliver(frame);
          pending.finish([true, null]);
        }
        return;
      case "room.left":
        if (!attempt.leaveIds.has(id)) return;
        pending?.finish([true, null]);
        this.finish("left");
        return;
      case "room.terminated":
        if (pending?.command === "room.terminate") pending.finish([true, null]);
        return;
      case "chat.sent": {
        const chat = this.chats.get(id);
        if (chat) chat.finish([frame.payload, null]);
        else this.dependencies.deliver(frame);
        return;
      }
      case "error": {
        this.rejectRequest(
          attempt,
          id,
          frame.payload.code,
          socketExplanation(frame.payload.code, frame.payload.message),
        );
        return;
      }
      default: {
        if (
          frame.type === "upload.started" ||
          frame.type === "upload.authorized" ||
          frame.type === "upload.completed" ||
          frame.type === "upload.progress.accepted" ||
          frame.type === "upload.discard.accepted"
        ) {
          const upload = this.uploads.get(id);
          if (upload?.expected === frame.type) upload.finish([frame, null]);
          return;
        }
        const voice = this.voices.get(id);
        if (voice?.expected === frame.type) voice.finish([frame, null]);
      }
    }
  }

  private rejectRequest(
    attempt: Attempt,
    id: string,
    code: ErrorCode,
    detail?: string,
  ): void {
    attempt.leaveIds.delete(id);
    const command = this.pending.get(id);
    const chat = this.chats.get(id);
    const upload = this.uploads.get(id);
    const voice = this.voices.get(id);
    if (!command && !chat && !upload && !voice) {
      console.warn("Room server reported an uncorrelated error.", code);
      const reference = reportError("socket", {
        code,
        ...(detail ? { message: detail } : {}),
      });
      this.dependencies.notice?.({
        type: "server-error",
        code,
        detail,
        ...(reference ? { reference } : {}),
      });
      return;
    }

    command?.finish(socketFailure(code, detail));
    chat?.finish(socketFailure(code, detail));
    upload?.finish(socketFailure(code, detail));
    voice?.finish(socketFailure(code, detail));
  }

  /**
   * Bounds correlation history without replacing unresolved leave IDs. Only
   * one successful leave is possible, so stale IDs can be discarded FIFO.
   */
  private rememberLeave(attempt: Attempt, requestId: string): boolean {
    if (attempt.leaveIds.size === OUTSTANDING_LIMIT) {
      const oldestSettled = [...attempt.leaveIds].find(
        (id) => !this.pending.has(id),
      );
      if (oldestSettled === undefined) return false;
      attempt.leaveIds.delete(oldestSettled);
    }
    attempt.leaveIds.add(requestId);
    return true;
  }

  private lost(attempt: Attempt): void {
    if (this.active !== attempt) return;
    const { admission, clock, graceMs, later, update } = this.dependencies;
    const now = clock();
    if (!this.lossLogged) {
      console.warn(
        "Room connection lost.",
        attempt.ready ? "established connection" : "connection attempt",
      );
      this.lossLogged = true;
    }
    if (attempt.ready)
      this.deadline = Math.min(admission.expiresAt, now + graceMs);
    this.releaseAttempt();
    if (now >= this.deadline) {
      this.connectionTimedOut();
      return;
    }
    update("reconnecting");
    const retryAt = now + RETRY_DELAY_MS;
    const next = Math.min(this.deadline, retryAt);
    if (now >= next) this.connect();
    else this.retry = later(() => this.connect(), next - now);
  }

  private connectionTimedOut(): void {
    const reference =
      this.dependencies.clock() < this.dependencies.admission.expiresAt
        ? reportError("socket", { name: "TimeoutError" })
        : undefined;
    this.failUnavailable(reference);
  }

  private failUnavailable(reference?: string): void {
    this.dependencies.notice?.({
      type: "unavailable",
      ...(reference ? { reference } : {}),
    });
    this.finish("unavailable");
  }

  private releaseAttempt(): void {
    const attempt = this.active;
    this.active = null;
    attempt?.cancelDeadline();
    attempt?.release();
    for (const pending of [...this.pending.values()])
      pending.finish(localFailure("disconnected"));
    for (const chat of [...this.chats.values()])
      chat.finish(localFailure("disconnected"));
    for (const upload of [...this.uploads.values()])
      upload.finish(localFailure("disconnected"));
    for (const voice of [...this.voices.values()])
      voice.finish(localFailure("disconnected"));
  }

  private finish(state: "closed" | "left" | "unavailable"): void {
    this.dispose();
    this.dependencies.update(state);
  }
}
