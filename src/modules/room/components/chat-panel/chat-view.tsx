import {
  useEffect,
  useMemo,
  useRef,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import type { ChatMessage } from "@/shared/rest/types";
import { chatErrorText } from "../../messages";
import {
  useErrorToast,
  useKeyedErrorToasts,
} from "../../hooks/use-error-toast";

type ChatItem = {
  message: ChatMessage;
  pending?: boolean;
  error?: string;
};

type Props = {
  messages: ChatItem[];
  cursor: string | null;
  text: string;
  loading: boolean;
  historyError: string;
  maxLength: number;
  onTextChange: (value: string) => void;
  onLoadOlder: () => void;
  onSend: (event: FormEvent) => void;
};

export default function ChatView({
  messages,
  cursor,
  text,
  loading,
  historyError,
  maxLength,
  onTextChange,
  onLoadOlder,
  onSend,
}: Props) {
  const field = useRef<HTMLTextAreaElement>(null);
  useErrorToast(historyError ? chatErrorText(historyError, maxLength) : "");
  const messageErrors = useMemo(
    () =>
      messages.flatMap(({ message, error }) =>
        error
          ? [
              {
                key: `${message.id}:${error}`,
                message: chatErrorText(error, maxLength),
              },
            ]
          : [],
      ),
    [messages, maxLength],
  );
  useKeyedErrorToasts(messageErrors);

  useEffect(() => {
    const input = field.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
  }, [text]);

  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    ) {
      return;
    }
    event.preventDefault();
    if (!event.currentTarget.value.trim()) return;
    event.currentTarget.form?.requestSubmit();
  };

  return (
    <aside className="chat-panel" aria-label="Room chat">
      <header className="chat-heading">
        <h2>Chat</h2>
        <p className="chat-retention">
          Chat history is retained until this room expires.
        </p>
      </header>
      {cursor && (
        <button
          className="text-button chat-older"
          onClick={onLoadOlder}
          disabled={loading}
        >
          Load older messages
        </button>
      )}
      {loading && (
        <p className="chat-state" role="status">
          Loading chat…
        </p>
      )}
      <ol
        className="chat-list"
        aria-live="polite"
        aria-relevant="additions text"
      >
        {messages.map(({ message, pending, error }) => (
          <li className="chat-message" key={message.id}>
            <div className="chat-message-heading">
              <strong>{message.displayName}</strong>
              <time dateTime={new Date(message.createdAt).toISOString()}>
                {pending
                  ? "Sending…"
                  : error
                    ? "Not sent"
                    : new Date(message.createdAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
              </time>
            </div>
            <p>{message.text}</p>
          </li>
        ))}
        {!messages.length && !loading && (
          <li className="chat-empty">
            No messages yet. Start the conversation.
          </li>
        )}
      </ol>
      <form className="chat-composer" onSubmit={onSend}>
        <label className="sr-only" htmlFor="chat-message">
          Message
        </label>
        <textarea
          ref={field}
          id="chat-message"
          value={text}
          rows={1}
          onChange={(event) => onTextChange(event.target.value)}
          onKeyDown={onComposerKeyDown}
          maxLength={maxLength}
          placeholder="Write a message…"
        />
        <button
          className="secondary-button"
          type="submit"
          disabled={!text.trim()}
        >
          Send
        </button>
      </form>
    </aside>
  );
}
