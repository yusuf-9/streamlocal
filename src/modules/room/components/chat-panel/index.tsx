import { usePublicConfig } from "@/app/providers/public-config.context";
import type { RoomSnapshot } from "@/shared/rest";
import type useAudioConference from "../../hooks/use-audio-conference";
import useChat from "../../hooks/use-chat";
import VoiceControls from "../voice-controls";
import ChatView from "./chat-view";

type Voice = ReturnType<typeof useAudioConference>;
type Props = {
  roomId: string;
  snapshot: RoomSnapshot;
  voice: Voice;
};

export default function ChatPanel({ roomId, snapshot, voice }: Props) {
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
      participants={snapshot.participants}
      hostParticipantId={snapshot.hostParticipantId}
      selfParticipantId={snapshot.selfParticipantId}
      volumes={voice.volumes}
      onVolumeChange={voice.setVolume}
      voiceControls={<VoiceControls voice={voice} />}
      onTextChange={chat.setText}
      onLoadOlder={() => void chat.loadOlder()}
      onSend={chat.send}
    />
  );
}
