import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import { Send } from "lucide-react";
import { countCodePoints, isChatBodyValid } from "@/shared/chat/body";
import { splitChatText } from "@/shared/chat/links";
import { useRoomStore } from "../contexts/store.context";
import type { ChatDeliveryState } from "../store/room.store";

interface Props {
  visible?: boolean;
  snapshot: RoomSnapshot;
  connected: boolean;
  maxLength: number;
  sendChat: (body: string, clientMessageId?: string) => void;
}

interface VisibleMessage {
  readonly key: string;
  readonly participantId: string | null;
  readonly displayName: string;
  readonly body: string;
  readonly createdAt: number;
  readonly delivery: ChatDeliveryState | "SENT";
}

/**
 * Renders the room-lifetime chat history together with this browser's
 * unacknowledged submissions. Confirmed messages stay in server order;
 * pending and failed entries follow at the newest end so a just-sent message
 * remains visible even when the browser clock differs from the server's.
 */
export default function ChatPanel({
  visible = true,
  snapshot,
  connected,
  maxLength,
  sendChat,
}: Props) {
  const outbox = useRoomStore((state) => state.outbox);
  const [draft, setDraft] = useState("");
  const [unread, setUnread] = useState(0);
  const logRef = useRef<HTMLOListElement>(null);

  const composerRef = useRef<HTMLTextAreaElement>(null);
  const following = useRef(true);
  const previousCount = useRef(0);

  const messages = useMemo(() => {
    const authoritative: VisibleMessage[] = snapshot.messages.map(
      (message) => ({
        key: message.id,
        participantId: message.participantId,
        displayName: message.displayName,
        body: message.body,
        createdAt: message.createdAt,
        delivery: "SENT",
      }),
    );
    const local: VisibleMessage[] = outbox.map((message) => ({
      key: message.clientMessageId,
      participantId: snapshot.selfParticipantId,
      displayName: message.displayName,
      body: message.body,
      createdAt: message.createdAt,
      delivery: message.delivery,
    }));
    return [...authoritative, ...local];
  }, [outbox, snapshot]);

  const length = countCodePoints(draft);
  const overLimit = length > maxLength;
  const sendable = connected && isChatBodyValid(draft, maxLength);

  useEffect(() => {
    const added = Math.max(0, messages.length - previousCount.current);
    previousCount.current = messages.length;
    if (following.current) {
      const log = logRef.current;
      if (log) log.scrollTop = log.scrollHeight;
    } else if (added > 0) {
      setUnread((count) => count + added);
    }
  }, [messages.length, visible]);

  useEffect(() => {
    const composer = composerRef.current;
    if (!composer) return;
    composer.style.height = "auto";
    composer.style.height = `${Math.min(composer.scrollHeight, 160)}px`;
  }, [draft, visible]);

  function submit(): void {
    if (!sendable) return;
    sendChat(draft);
    setDraft("");
  }

  /**
   * Enter submits while Shift+Enter inserts a newline. An active input method
   * composition owns Enter, so confirming a candidate never sends the message.
   */
  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key !== "Enter" || event.shiftKey) return;
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    submit();
  }

  function follow(): void {
    following.current = true;
    setUnread(0);
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }

  return (
    <section className="room-panel chat-panel" aria-labelledby="chat-heading">
      <h2 id="chat-heading">Chat</h2>
      <ol
        ref={logRef}
        className="chat-log"
        aria-live="polite"
        aria-relevant="additions"
        onScroll={() => {
          const log = logRef.current;
          if (!log) return;
          const atEnd =
            log.scrollHeight - log.scrollTop - log.clientHeight < 32;
          following.current = atEnd;
          if (atEnd) setUnread(0);
        }}
      >
        {messages.map((message) => (
          <li
            key={message.key}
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
                {message.participantId === snapshot.selfParticipantId && (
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
        ))}
      </ol>

      {unread > 0 && (
        <button
          type="button"
          className="chat-unread"
          onClick={follow}
          aria-label={`Jump to ${unread} new ${unread === 1 ? "message" : "messages"}`}
        >
          {unread} new {unread === 1 ? "message" : "messages"}
        </button>
      )}
      <p className="chat-help" id="chat-help">
        Press Enter to send. Shift+Enter adds a new line.
      </p>
      <form
        className="chat-composer"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label className="sr-only" htmlFor="chat-draft">
          Message
        </label>
        <textarea
          disabled={!connected}
          id="chat-draft"
          ref={composerRef}
          value={draft}
          rows={1}
          placeholder={
            connected ? "Write a message…" : "Reconnecting — sending is paused"
          }
          aria-describedby="chat-help chat-count"
          aria-invalid={overLimit}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={keyDown}
        />
        <div className="chat-composer-actions">
          <span
            id="chat-count"
            className={
              overLimit ? "chat-counter chat-counter-invalid" : "chat-counter"
            }
            aria-label={`${length} of ${maxLength} characters used`}
            aria-live="polite"
          >
            {length}/{maxLength}
          </span>
          <button
            type="submit"
            className="shell-button button-primary chat-send"
            disabled={!sendable}
          >
            <Send size={16} aria-hidden="true" /> Send
          </button>
        </div>
      </form>
    </section>
  );
}
