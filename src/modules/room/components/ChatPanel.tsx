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
import { useRoomStore } from "../contexts/store.context";
import ChatMessage, { type VisibleChatMessage } from "./ChatMessage";

interface Props {
  visible?: boolean;
  snapshot: RoomSnapshot;
  connected: boolean;
  maxLength: number;
  sendChat: (body: string, clientMessageId?: string) => void;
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
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const logRef = useRef<HTMLOListElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  const messages = useMemo(() => {
    const authoritative: VisibleChatMessage[] = snapshot.messages.map(
      (message) => ({
        key: message.id,
        participantId: message.participantId,
        displayName: message.displayName,
        body: message.body,
        createdAt: message.createdAt,
        delivery: "SENT",
      }),
    );
    const local: VisibleChatMessage[] = outbox.map((message) => ({
      key: message.clientMessageId,
      participantId: snapshot.selfParticipantId,
      displayName: message.displayName,
      body: message.body,
      createdAt: message.createdAt,
      delivery: message.delivery,
    }));
    return [...authoritative, ...local];
  }, [outbox, snapshot.messages, snapshot.selfParticipantId]);

  const length = countCodePoints(draft);
  const overLimit = length > maxLength;
  const sendable = connected && isChatBodyValid(draft, maxLength);

  // Freeze the count once when the reader scrolls away. Reconciliation
  // replaces a pending row in place and must not add a second unread item.
  const unread =
    pausedAt === null ? 0 : Math.max(0, messages.length - pausedAt);

  useEffect(() => {
    const log = logRef.current;
    if (log && visible && pausedAt === null) log.scrollTop = log.scrollHeight;
  }, [messages.length, pausedAt, visible]);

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
    setPausedAt(null);
  }

  function handleScroll(): void {
    const log = logRef.current;
    if (!log || !visible) return;
    const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 32;
    setPausedAt((previous) => (atEnd ? null : (previous ?? messages.length)));
  }

  return (
    <section className="room-panel chat-panel" aria-labelledby="chat-heading">
      <h2 id="chat-heading">Chat</h2>
      <ol
        ref={logRef}
        className="chat-log"
        aria-live="polite"
        aria-relevant="additions"
        onScroll={handleScroll}
      >
        {messages.map((message) => (
          <ChatMessage
            key={message.key}
            message={message}
            selfParticipantId={snapshot.selfParticipantId}
            connected={connected}
            sendChat={sendChat}
          />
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
