import useChat from "../../hooks/use-chat";
import ChatView from "./chat-view";

type Props = { roomId: string };

export default function ChatPanel({ roomId }: Props) {
  const chat = useChat(roomId);
  return (
    <ChatView
      messages={chat.messages}
      cursor={chat.cursor}
      text={chat.text}
      loading={chat.loading}
      historyError={chat.historyError}
      onTextChange={chat.setText}
      onLoadOlder={() => void chat.loadOlder()}
      onSend={chat.send}
    />
  );
}
