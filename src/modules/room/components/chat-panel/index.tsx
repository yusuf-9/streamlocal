import { usePublicConfig } from "@/app/providers/public-config.context";
import useChat from "../../hooks/use-chat";
import ChatView from "./chat-view";

type Props = { roomId: string };

export default function ChatPanel({ roomId }: Props) {
  const chat = useChat(roomId);
  const config = usePublicConfig();
  return (
    <ChatView
      messages={chat.messages}
      cursor={chat.cursor}
      text={chat.text}
      loading={chat.loading}
      historyError={chat.historyError}
      maxLength={config?.chatMaxLength ?? 2000}
      onTextChange={chat.setText}
      onLoadOlder={() => void chat.loadOlder()}
      onSend={chat.send}
    />
  );
}
