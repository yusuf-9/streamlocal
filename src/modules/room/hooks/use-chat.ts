import { useEffect, useState, type FormEvent } from "react";
import { useRoomDependencies } from "../contexts/dependencies.context";
import { useRoomStore } from "../contexts/store.context";

export default function useChat(roomId: string) {
  const { api, socket } = useRoomDependencies();
  const snapshot = useRoomStore((state) => state.snapshot);
  const messages = useRoomStore((state) => state.chatMessages);
  const cursor = useRoomStore((state) => state.chatCursor);
  const chatHistoryError = useRoomStore((state) => state.chatHistoryError);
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
        if (active) setHistoryError("HISTORY_UNAVAILABLE");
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
      setHistoryError("OLDER_UNAVAILABLE");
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
      failChatMessage(clientMessageId, "RECONNECTING");
    }
  };

  return {
    messages,
    cursor,
    text,
    setText,
    loading,
    historyError: historyError || chatHistoryError || "",
    loadOlder,
    send,
  };
}
