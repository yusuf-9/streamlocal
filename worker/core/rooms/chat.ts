import {
  EVENTS,
  PROTOCOL_VERSION,
  type ServerToClientMessage,
} from "../../../src/shared/ws";
import CustomError from "../../utility-types/error";
import type ParticipantDirectory from "./directory";
import {
  CHAT_HISTORY_LIMIT,
  CHAT_PAGE_SIZE,
  CHAT_RECORD_TYPE,
  chatRecordSchema,
  type RoomParticipant,
} from "./records";

function normalizeChatText(text: string): string {
  return Array.from(text.normalize("NFKC"))
    .filter((character) => {
      const point = character.codePointAt(0) ?? 0;
      return point >= 32 || character === "\n" || character === "\t";
    })
    .join("")
    .trim();
}

/** Persisted room chat and its authorized history pages. */
export default class RoomChat {
  constructor(private readonly directory: ParticipantDirectory) {}

  public async history(token: string, cursor: string | null, now: number) {
    await this.directory.authenticatedParticipant(token, now);
    const parsedCursor = cursor
      ? /^(\d+):([a-f0-9-]{36})$/i.exec(cursor)
      : null;
    if (cursor && !parsedCursor) {
      throw new CustomError(
        400,
        "CHAT_CURSOR_INVALID",
        "Chat cursor is invalid.",
      );
    }
    const before = parsedCursor
      ? {
          createdAt: Number(parsedCursor[1]),
          id: parsedCursor[2].toLowerCase(),
        }
      : null;
    const messages = this.messages().filter(
      (message) =>
        !before ||
        message.createdAt < before.createdAt ||
        (message.createdAt === before.createdAt && message.id < before.id),
    );
    messages.sort(
      (left, right) =>
        left.createdAt - right.createdAt || left.id.localeCompare(right.id),
    );
    const page = messages.slice(-CHAT_PAGE_SIZE);
    return {
      messages: page,
      nextCursor:
        messages.length > page.length && page.length
          ? `${page[0].createdAt}:${page[0].id}`
          : null,
    };
  }

  public async send(
    token: string,
    rawText: string,
    clientMessageId: string,
    now: number,
  ) {
    const participant = await this.directory.authenticatedParticipant(
      token,
      now,
    );
    return this.sendForParticipant(participant, rawText, clientMessageId, now);
  }

  public async sendForParticipant(
    participant: RoomParticipant,
    rawText: string,
    clientMessageId: string,
    now: number,
  ) {
    const text = normalizeChatText(rawText);
    const maxLength = this.directory.config.app.chatMaxLength;
    if (!text || Array.from(text).length > maxLength) {
      throw new CustomError(
        400,
        "CHAT_INVALID",
        `Messages must be 1 to ${maxLength} characters.`,
      );
    }
    const windowMs =
      this.directory.config.app.chatRateLimitWindowSeconds * 1000;
    const recent = this.messages().filter(
      (message) =>
        message.participantId === participant.id &&
        message.createdAt > now - windowMs,
    );
    if (recent.length >= this.directory.config.app.chatRateLimitCount) {
      throw new CustomError(
        429,
        "CHAT_RATE_LIMITED",
        "You’re sending messages too quickly. Try again shortly.",
      );
    }
    const message = {
      id: crypto.randomUUID(),
      participantId: participant.id,
      displayName: participant.displayName,
      text,
      createdAt: now,
    };
    this.directory.repository.writeRecord({
      recordId: `chat:${message.id}`,
      recordType: CHAT_RECORD_TYPE,
      payload: message,
      createdAt: now,
    });
    const all = this.directory.repository.listRecords(CHAT_RECORD_TYPE);
    for (const old of all.slice(
      0,
      Math.max(0, all.length - CHAT_HISTORY_LIMIT),
    )) {
      this.directory.repository.deleteRecord(old.recordId);
    }
    for (const socket of this.directory.ctx.getWebSockets()) {
      const connected = socket.deserializeAttachment() as {
        participantId?: string;
      } | null;
      try {
        socket.send(
          JSON.stringify({
            version: PROTOCOL_VERSION,
            type: EVENTS.CHAT_MESSAGE,
            message,
            ...(connected?.participantId === participant.id
              ? { clientMessageId }
              : {}),
          } satisfies ServerToClientMessage),
        );
      } catch {
        socket.close();
      }
    }
    return message;
  }

  private messages() {
    return this.directory.repository
      .listRecords(CHAT_RECORD_TYPE)
      .flatMap((record) => {
        const parsed = chatRecordSchema.safeParse(record.payload);
        return parsed.success ? [parsed.data] : [];
      });
  }
}
