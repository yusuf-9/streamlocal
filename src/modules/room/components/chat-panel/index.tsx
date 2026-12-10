import { useEffect, useState, type FormEvent } from "react";
import { useRoomDependencies } from "../../contexts/dependencies.context";
import { useRoomStore } from "../../contexts/store.context";

type Props = { roomId: string };

export default function ChatPanel({ roomId }: Props) {
  const { api, socket } = useRoomDependencies();
  const snapshot = useRoomStore((state) => state.snapshot);
  const messages = useRoomStore((state) => state.chatMessages);
  const cursor = useRoomStore((state) => state.chatCursor);
  const setChatPage = useRoomStore((state) => state.setChatPage);
  const addPendingChat = useRoomStore((state) => state.addPendingChat);
  const failChatMessage = useRoomStore((state) => state.failChatMessage);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    void api
      .getChatHistory(roomId)
      .then((page) => {
        if (active) setChatPage(page.messages, page.nextCursor);
      })
      .catch(() => {
        if (active) setHistoryError("Chat history could not be loaded.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, roomId, setChatPage]);

  const loadOlder = async () => {
    if (!cursor || loading) return;
    setLoading(true);
    setHistoryError("");
    try {
      const page = await api.getChatHistory(roomId, cursor);
      setChatPage(page.messages, page.nextCursor);
    } catch {
      setHistoryError("Older messages could not be loaded. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const send = (event: FormEvent) => {
    event.preventDefault();
    const value = text.trim();
    if (!value || !snapshot) return;
    const clientMessageId = crypto.randomUUID();
    const participant = snapshot.participants.find(
      (person) => person.id === snapshot.selfParticipantId,
    );
    if (!participant) return;
    addPendingChat(
      clientMessageId,
      value,
      participant.id,
      participant.displayName,
    );
    setText("");
    if (!socket.sendChatMessage(value, clientMessageId)) {
      failChatMessage(
        clientMessageId,
        "You are reconnecting. Please try sending again.",
      );
    }
  };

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
          onClick={() => void loadOlder()}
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
          {historyError}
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
                {error}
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
      <form className="chat-composer" onSubmit={send}>
        <label className="sr-only" htmlFor="chat-message">
          Message
        </label>
        <textarea
          id="chat-message"
          value={text}
          onChange={(event) => setText(event.target.value)}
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
