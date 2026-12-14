import type { ChatMessage } from "../../../src/shared/contracts/domain";
import type { ErrorCode, Result } from "../../../src/shared/contracts/http";
import type { ChatSendPayload } from "../../../src/shared/contracts/realtime";
import { isChatBodyValid } from "../../../src/shared/chat/body";
import type { RoomRepository } from "./repository";

export interface ChatDelivery {
  readonly message: ChatMessage;
  readonly isNew: boolean;
}

export type ChatSendOutcome = Result<ChatDelivery, ErrorCode>;

/**
 * Persists participant-authored chat as an idempotent, immutable operation.
 *
 * The server owns message identity and timestamps. A submission is keyed by
 * `(participantId, clientMessageId)`; if that key already exists, the persisted
 * message is returned with `isNew: false` so the transport acknowledges the
 * retry without broadcasting it again.
 *
 * Validation and persistence run in one synchronous Durable Object
 * transaction. The unique database constraint provides a final safety net if
 * the in-process check is ever bypassed.
 */
export class RoomChat {
  constructor(
    private readonly repository: RoomRepository,
    private readonly maxLength: number,
    private readonly randomId: () => string,
  ) {}

  /**
   * Validates the plain-text body and commits at most one message.
   *
   * An invalid body is an expected operational failure. Database failures are
   * unexpected and propagate to the transport boundary, which reports a safe
   * failure without acknowledging the message.
   */
  send(
    participantId: string,
    payload: ChatSendPayload,
    now: number,
  ): ChatSendOutcome {
    if (!isChatBodyValid(payload.body, this.maxLength))
      return [null, "CHAT_INVALID"];

    return this.repository.transact(() => {
      const existing = this.repository.findChatMessage(
        participantId,
        payload.clientMessageId,
      );
      if (existing) return [{ message: existing, isNew: false }, null];
      const message = this.repository.insertChatMessage({
        id: this.randomId(),
        participantId,
        clientMessageId: payload.clientMessageId,
        body: payload.body,
        createdAt: now,
      });
      return [{ message, isNew: true }, null];
    });
  }
}
