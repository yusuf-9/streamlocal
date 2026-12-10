import type { FormEvent } from "react";
import type { ChatMessage } from "@/shared/rest/types";
import { chatErrorText } from "../../messages";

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
  onTextChange,
  onLoadOlder,
  onSend,
}: Props) {
  return (
    <aside className="panel chat-panel" aria-label="Room chat">
      <div className="chat-heading">
        <div>
          <p className="eyebrow">Say hello</p>
          <h2>Chat</h2>
        </div>
      </div>
      <p className="chat-retention">
        Chat history is retained until this room expires.
      </p>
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
      {historyError && (
        <p className="error-note" role="alert">
          {chatErrorText(historyError)}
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
                  : new Date(message.createdAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
              </time>
            </div>
            <p>{message.text}</p>
            {error && (
              <span className="chat-message-error" role="status">
                {chatErrorText(error)}
              </span>
            )}
          </li>
        ))}
        {!messages.length && !loading && (
          <li className="chat-state">
            No messages yet. Start the conversation.
          </li>
        )}
      </ol>
      <form className="chat-composer" onSubmit={onSend}>
        <label className="sr-only" htmlFor="chat-message">
          Message
        </label>
        <textarea
          id="chat-message"
          value={text}
          onChange={(event) => onTextChange(event.target.value)}
          maxLength={4000}
          rows={2}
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
