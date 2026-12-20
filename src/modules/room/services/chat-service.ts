import { socketDetail } from "./socket-failure";
import { reportError } from "@/common/services/error-reporting";
import type { StoreApi } from "zustand/vanilla";
import { isChatBodyValid } from "@/shared/chat/body";
import type { ChatMessage } from "@/shared/contracts/domain";
import type { ErrorCode, Result } from "@/shared/contracts/http";
import type { RoomState } from "../store/room.store";

/**
 * Chat notices emitted for React to display. The service never presents
 * toasts or writes to the composer.
 */
export type ChatServiceNotice =
  | { type: "unavailable" }
  | { type: "invalid" }
  | {
      type: "send-failed";
      code: ErrorCode;
      detail?: string;
      reference?: string;
    };

interface ChatServiceOptions {
  store: StoreApi<RoomState>;
  clock: () => number;
  randomId: () => string;
  maxLength: number;
  send: (
    clientMessageId: string,
    body: string,
  ) => Promise<Result<ChatMessage, ErrorCode>>;
  onNotice: (notice: ChatServiceNotice) => void;
}

/**
 * Owns chat validation, outbox transitions, send and retry for one admitted
 * room. Acknowledgements and snapshots reconcile through the scoped store.
 * Disposal drops late completions so a retired room is not updated.
 */
export class ChatService {
  private disposed = false;

  constructor(private readonly options: ChatServiceOptions) {}

  /**
   * Validates the body, queues a pending outbox entry and submits it on the
   * admitted connection. Retry must pass the original client message id so
   * the server can acknowledge the same persisted message.
   */
  send(body: string, clientMessageId = this.options.randomId()): void {
    if (this.disposed) return;

    const state = this.options.store.getState();
    const snapshot = state.snapshot;
    if (!snapshot) {
      this.options.onNotice({ type: "unavailable" });
      return;
    }
    if (!isChatBodyValid(body, this.options.maxLength)) {
      this.options.onNotice({ type: "invalid" });
      return;
    }
    const self = snapshot.participants.find(
      ({ id }) => id === snapshot.selfParticipantId,
    );
    if (!self) {
      this.options.onNotice({ type: "unavailable" });
      return;
    }

    state.queueChat({
      clientMessageId,
      body,
      displayName: self.displayName,
      createdAt: this.options.clock(),
    });
    void this.deliver(clientMessageId, body);
  }

  /**
   * Ends this chat scope. In-flight send completions neither update the
   * store nor emit notices after this call.
   */
  dispose(): void {
    this.disposed = true;
  }

  /**
   * Applies the correlated send result. Expected transport failures mark the
   * outbox entry failed. Unexpected throws settle the same entry so the UI
   * cannot remain pending, and they are logged without classifying the cause
   * as a routine transport code in the diagnostic.
   */
  private async deliver(clientMessageId: string, body: string): Promise<void> {
    try {
      const result = await this.options.send(clientMessageId, body);
      const [message, error] = result;
      if (this.disposed) return;
      if (error) {
        this.fail(clientMessageId, error, socketDetail(result));
        return;
      }
      if (message) {
        this.options.store.getState().applyChatMessage(message);
        return;
      }
      this.failUnexpected(clientMessageId, "empty chat result");
    } catch (error: unknown) {
      if (this.disposed) return;
      this.failUnexpected(clientMessageId, error);
    }
  }

  private fail(
    clientMessageId: string,
    code: ErrorCode,
    detail?: string,
  ): void {
    this.options.store.getState().failChat(clientMessageId);
    const reference = reportError("chat", { code, message: detail });
    console.warn("Chat message failed.", code);
    this.options.onNotice({ type: "send-failed", code, detail, reference });
  }

  private failUnexpected(clientMessageId: string, error: unknown): void {
    this.options.store.getState().failChat(clientMessageId);
    const reference = reportError("chat", error);
    if (error instanceof Error)
      console.error(
        "Chat message failed with an unexpected error.",
        error.name || "Error",
      );
    else console.error("Chat message failed with an unexpected value.");
    this.options.onNotice({
      type: "send-failed",
      reference,
      code: "UNAVAILABLE",
    });
  }
}
