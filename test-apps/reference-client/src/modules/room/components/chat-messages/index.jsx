import { useEffect, useRef, useState } from "react";
import { Loader2, MessageSquare, SendHorizonal } from "lucide-react";
import useStore from "../../../../store";
import { generateUUID } from "../../utils";
import { Avatar } from "../../../../components/ui/Avatar";
import { IconButton } from "../../../../components/ui/IconButton";
import { cn } from "../../../../lib/cn";

function ChatMessage({ message: msg, authorName, isOwnMessage }) {
  return (
    <div className={cn("flex gap-2.5", isOwnMessage && "flex-row-reverse")}>
      <Avatar name={authorName} size="sm" className="mt-0.5" />

      <div className={cn("flex min-w-0 max-w-[82%] flex-col", isOwnMessage && "items-end")}>
        <div className="flex items-center gap-1.5 px-1">
          <span className="text-xs font-semibold text-muted-strong">
            {isOwnMessage ? "You" : authorName}
          </span>
          <span className="text-[10px] text-muted">
            {new Date(msg.createdAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
          {msg.pending && <Loader2 className="h-3 w-3 animate-spin text-muted" />}
        </div>

        <div
          className={cn(
            "mt-1 whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm leading-relaxed",
            isOwnMessage
              ? "rounded-br-sm bg-accent text-canvas"
              : "rounded-bl-sm bg-surface-raised text-foreground",
          )}
        >
          {msg.content}
        </div>
      </div>
    </div>
  );
}

export function ChatMessages() {
  const { messages, user, members, roomManager, addMessage } = useStore();
  const [message, setMessage] = useState("");
  const listRef = useRef(null);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
  }, [messages.length]);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!message.trim() || !roomManager) return;

    const tempMessage = {
      id: generateUUID(),
      userId: user.id,
      content: message.trim(),
      roomId: user.roomId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      pending: true,
    };

    addMessage(tempMessage);
    roomManager.sendChatMessage(tempMessage.content, tempMessage.id);
    setMessage("");
  };

  const getAuthorName = (userId) => {
    const member = members.find((item) => item.id === userId);
    return member ? member.name : "Guest";
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={listRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-raised text-muted ring-1 ring-white/10">
              <MessageSquare className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-medium text-foreground">No messages yet</p>
            <p className="mt-1 max-w-[220px] text-xs leading-relaxed text-muted">
              Messages sent during the call will appear here for everyone.
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <ChatMessage
              key={msg.id}
              message={msg}
              authorName={getAuthorName(msg.userId)}
              isOwnMessage={msg.userId === user.id}
            />
          ))
        )}
      </div>

      <form onSubmit={handleSubmit} className="border-t border-border bg-surface p-3">
        <div className="flex items-end gap-2 rounded-xl border border-border bg-canvas/60 p-1.5 focus-within:border-accent/50 focus-within:ring-2 focus-within:ring-accent/20">
          <label htmlFor="chat-message" className="sr-only">
            Message
          </label>
          <input
            id="chat-message"
            type="text"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            placeholder="Send a message"
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent px-2 py-1.5 text-sm text-foreground placeholder:text-muted focus:outline-none"
          />
          <IconButton
            type="submit"
            label="Send message"
            size="sm"
            tone={message.trim() ? "active" : "ghost"}
            disabled={!message.trim()}
            className="disabled:bg-transparent disabled:text-muted"
          >
            <SendHorizonal />
          </IconButton>
        </div>
      </form>
    </div>
  );
}
