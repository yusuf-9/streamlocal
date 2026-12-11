import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { ChatMessage } from "@/shared/rest/types";
import type { Participant } from "@/shared/rest";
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
  participants: Participant[];
  hostParticipantId: string;
  selfParticipantId: string;
  voiceControls: ReactNode;
  volumes: Record<string, number>;
  onVolumeChange: (participantId: string, volume: number) => void;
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
  participants,
  hostParticipantId,
  selfParticipantId,
  voiceControls,
  volumes,
  onVolumeChange,
  onTextChange,
  onLoadOlder,
  onSend,
}: Props) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [volumeFor, setVolumeFor] = useState<string | null>(null);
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
      <div className="participants-row">
        <div className="participants-summary">
          <strong>Participants</strong>
          <span
            className="avatar-stack"
            aria-label={`${participants.length} participants`}
          >
            {participants.map((participant) => {
              const talking =
                participant.isSpeaking && !participant.microphoneMuted;
              const label = `${participant.displayName}${
                participant.id === selfParticipantId ? " (you)" : ""
              }${participant.id === hostParticipantId ? " · Host" : ""}`;
              const state =
                participant.presence === "reconnecting"
                  ? "reconnecting"
                  : participant.microphoneAvailable === false
                    ? "listening"
                    : talking
                      ? "talking"
                      : participant.microphoneMuted
                        ? "muted"
                        : "unmuted";
              const remote =
                participant.id !== selfParticipantId &&
                Boolean(participant.audioSessionId);
              return (
                <span className="participant-avatar-wrap" key={participant.id}>
                  <button
                    type="button"
                    className={`participant-avatar is-${state}`}
                    data-tooltip={label}
                    aria-label={`${label}. ${state}`}
                    aria-expanded={volumeFor === participant.id}
                    title={`${label} · ${state}`}
                    onClick={() =>
                      setVolumeFor((current) =>
                        remote && current !== participant.id
                          ? participant.id
                          : null,
                      )
                    }
                  >
                    {participant.displayName.slice(0, 1).toUpperCase()}
                    {participant.id === hostParticipantId && (
                      <span className="host-badge" aria-label="Host">
                        ♛
                      </span>
                    )}
                    <span className="voice-badge" aria-hidden="true">
                      {state === "talking"
                        ? "◖"
                        : state === "muted"
                          ? "×"
                          : state === "unmuted"
                            ? "•"
                            : "…"}
                    </span>
                  </button>
                  {volumeFor === participant.id && remote && (
                    <label className="avatar-volume">
                      Voice
                      <input
                        aria-label={`Voice volume for ${participant.displayName}`}
                        type="range"
                        min="0"
                        max="1"
                        step="0.05"
                        value={volumes[participant.id] ?? 1}
                        onChange={(event) =>
                          onVolumeChange(
                            participant.id,
                            Number(event.target.value),
                          )
                        }
                      />
                    </label>
                  )}
                </span>
              );
            })}
          </span>
        </div>
        {voiceControls}
      </div>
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
