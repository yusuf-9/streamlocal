import { useEffect, useState } from "react";
import Button from "@/common/components/Button";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import type { useVoiceConnection } from "../hooks/use-voice-connection";
import { microphoneNotice } from "../voice-notice";
import ChatPanel from "./ChatPanel";
import ParticipantsPanel from "./ParticipantsPanel";
import RoomSidebar from "./RoomSidebar";

interface Props {
  video: React.ReactNode;
  upload: React.ReactNode;
  snapshot: RoomSnapshot;
  capacity: number;
  connected: boolean;
  chatMaxLength: number;
  voice: ReturnType<typeof useVoiceConnection>;
  sendChat: (body: string, clientMessageId?: string) => void;
}

/**
 * Arranges the player, upload panel and participant sidebar.
 */
export default function RoomOverview({
  snapshot,
  video,
  upload,
  capacity,
  connected,
  chatMaxLength,
  sendChat,
  voice,
}: Props) {
  const [now, tick] = useState(Date.now);
  const active = snapshot.playback.status !== "IDLE";

  // Playback labels advance locally while a video is active.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);

  return (
    <div className="room-main">
      <div className="room-stage">
        <div
          className={
            active ? "room-media-stack" : "room-media-stack room-media-waiting"
          }
        >
          {active ? video : null}
          {upload}
        </div>
      </div>
      <div>
        <div className="room-actions" aria-label="Voice controls">
          {(voice.view?.status === "FAILED" ||
            voice.view?.subscriptionUnavailable) && (
            <>
              <span role="status">
                {voice.view.status === "FAILED"
                  ? "Voice unavailable"
                  : "Some voice audio is unavailable"}
              </span>
              <Button disabled={!connected} onClick={voice.retry}>
                Retry voice
              </Button>
            </>
          )}
          {voice.view?.status === "FAILED" && (
            <p className="room-notice">
              {voice.view.voiceMessage} Video and chat are still available while
              the voice connection is unavailable.
              {voice.view.voiceReference &&
                " Error code: " + voice.view.voiceReference}
            </p>
          )}
          {voice.view?.subscriptionMessage && (
            <p className="room-notice">{voice.view.subscriptionMessage}</p>
          )}
          {voice.view?.audioBlocked && (
            <>
              <p className="room-notice">
                {voice.view.audioMessage ??
                  "Your browser blocked room audio. Select Enable audio to hear other participants."}
              </p>
              <Button onClick={voice.enableAudio}>Enable audio</Button>
            </>
          )}
          {voice.view?.capture === "unavailable" && (
            <p className="room-notice" role="status">
              {microphoneNotice(voice.view.captureIssue)}
              {voice.view.captureReference &&
                " Error code: " + voice.view.captureReference}
            </p>
          )}
        </div>

        <RoomSidebar
          snapshot={snapshot}
          participants={
            <ParticipantsPanel
              snapshot={snapshot}
              capacity={capacity}
              connected={connected}
              now={now}
              voice={voice}
            />
          }
          chat={(visible) => (
            <ChatPanel
              visible={visible}
              snapshot={snapshot}
              connected={connected}
              maxLength={chatMaxLength}
              sendChat={sendChat}
            />
          )}
        />
      </div>
    </div>
  );
}
