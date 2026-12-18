import { splitChatText } from "@/shared/chat/links";
import type { ChatDeliveryState } from "../store/room.store";

export interface VisibleChatMessage {
  readonly key: string;
  readonly participantId: string | null;
  readonly displayName: string;
  readonly body: string;
  readonly createdAt: number;
  readonly delivery: ChatDeliveryState | "SENT";
}

/**
 * Renders one confirmed or local chat entry, including safe links and retry
 * for a failed submission.
 */
export default function ChatMessage({
  message,
  selfParticipantId,
  connected,
  sendChat,
}: {
  message: VisibleChatMessage;
  selfParticipantId: string;
  connected: boolean;
  sendChat: (body: string, clientMessageId?: string) => void;
}) {
  return (
    <li
      className={
        message.delivery === "PENDING"
          ? "chat-message chat-message-pending"
          : message.delivery === "FAILED"
            ? "chat-message chat-message-failed"
            : "chat-message chat-message-sent"
      }
    >
      <span className="room-avatar" aria-hidden="true">
        {[...message.displayName][0]?.toLocaleUpperCase()}
      </span>
      <div className="chat-message-content">
        <div className="chat-meta">
          <strong>{message.displayName}</strong>
          {message.participantId === selfParticipantId && (
            <span className="participant-label">You</span>
          )}
          {message.delivery === "PENDING" && <span>Sending…</span>}
          <time dateTime={new Date(message.createdAt).toISOString()}>
            {new Date(message.createdAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>
        </div>
        <p className="chat-body">
          {splitChatText(message.body).map((segment, index) =>
            segment.type === "link" ? (
              <a
                key={index}
                href={segment.href}
                target="_blank"
                rel="noopener noreferrer nofollow"
              >
                {segment.text}
              </a>
            ) : (
              <span key={index}>{segment.text}</span>
            ),
          )}
        </p>
        {message.delivery === "FAILED" && (
          <p className="chat-failure" role="status">
            Not sent.{" "}
            <button
              type="button"
              className="chat-retry"
              disabled={!connected}
              onClick={() => sendChat(message.body, message.key)}
            >
              Retry
            </button>
          </p>
        )}
      </div>
    </li>
  );
}
