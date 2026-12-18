import { Mic, MicOff } from "lucide-react";
import { useEffect, useState } from "react";
import { participantTime, videoTime } from "@/shared/media/playback";
import Button from "@/common/components/Button";
import type { VoiceView } from "../services/voice-connection";
import { microphoneNotice, participantVoiceLabel } from "../voice-notice";
import type { useVoiceConnection } from "../hooks/use-voice-connection";
import type { RoomSnapshot, VoiceSession } from "@/shared/contracts/domain";
import type { MicStatus } from "@/shared/contracts/voice";
import RoomSidebar from "./RoomSidebar";
import ChatPanel from "./ChatPanel";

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

function timestamp(value: number) {
  return (
    <time dateTime={new Date(value).toISOString()}>
      {new Date(value).toLocaleString()}
    </time>
  );
}

/**
 * Displays the server's room dates and reserved membership. Host status is
 * derived from the authoritative pointer and ordered ahead of admission time.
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
  const { room, participants, selfParticipantId, voiceSessions } = snapshot;
  const [now, tick] = useState(Date.now);
  const active = snapshot.playback.status !== "IDLE";
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  const host = participants.find(({ id }) => id === room.hostParticipantId);
  const guests = participants
    .filter(({ id }) => id !== room.hostParticipantId)
    .sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id));
  const ordered = host ? [host, ...guests] : guests;
  return (
    <div className="room-main">
      <div className="room-stage">
        <div className="room-stage-heading">
          <h2>Now watching</h2>
          <span
            className={connected ? "room-connected" : undefined}
            role="status"
          >
            {connected ? "Room connected" : "Room reconnecting"}
          </span>
        </div>
        <div
          className={
            active ? "room-media-stack" : "room-media-stack room-media-waiting"
          }
        >
          {active ? video : null}
          {upload}
        </div>
        <div className="room-lifecycle">
          <dl className="room-dates">
            <div>
              <dt>Created</dt>
              <dd>{timestamp(room.createdAt)}</dd>
            </div>
            <div>
              <dt>Expires</dt>
              <dd>{timestamp(room.expiresAt)}</dd>
            </div>
          </dl>
          <p>
            The room closes automatically at the time shown above, even when it
            is empty. The host can also end it early.
          </p>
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
              Video and chat are still available while the voice connection is
              unavailable.
            </p>
          )}
          {voice.view?.audioBlocked && (
            <>
              <p className="room-notice">
                Your browser blocked room audio. Select Enable audio to hear
                other participants.
              </p>
              <Button onClick={voice.enableAudio}>Enable audio</Button>
            </>
          )}
          {voice.view?.capture === "unavailable" && (
            <p className="room-notice" role="status">
              {microphoneNotice(voice.view.captureIssue)}
            </p>
          )}
        </div>
        <RoomSidebar
          snapshot={snapshot}
          participants={
            <section
              className="room-panel participants-panel"
              aria-labelledby="participants-heading"
            >
              <h2 id="participants-heading">
                Participants ({participants.length}/{capacity})
              </h2>
              <ul className="participant-list">
                {ordered.map((participant) => (
                  <li
                    key={participant.id}
                    className={
                      participant.status === "DISCONNECTED" ||
                      (participant.id === selfParticipantId && !connected)
                        ? "participant-reconnecting"
                        : undefined
                    }
                  >
                    <span
                      className={
                        voice.view?.speaking.has(participant.id)
                          ? "room-avatar room-avatar-speaking"
                          : "room-avatar"
                      }
                      aria-hidden="true"
                    >
                      {[...participant.displayName][0]?.toLocaleUpperCase()}
                    </span>
                    <div className="participant-name">
                      <strong>{participant.displayName}</strong>
                      <div className="participant-labels">
                        {participant.id === room.hostParticipantId && (
                          <span>Host</span>
                        )}
                        {participant.id === selfParticipantId && (
                          <span>You</span>
                        )}
                      </div>
                    </div>
                    <span
                      className="participant-status"
                      title={
                        participant.status === "DISCONNECTED" ||
                        (participant.id === selfParticipantId && !connected)
                          ? "Disconnected. Waiting to reconnect."
                          : undefined
                      }
                    >
                      {participant.status === "CONNECTED" &&
                      !(participant.id === selfParticipantId && !connected)
                        ? "Connected"
                        : "Reconnecting"}
                    </span>
                    {active &&
                      snapshot.participantPlaybacks
                        .filter(
                          (report) => report.participantId === participant.id,
                        )
                        .map((report) => (
                          <span
                            className="participant-playback"
                            key={report.participantId}
                          >
                            {videoTime(
                              participantTime(
                                report,
                                now,
                                snapshot.video?.availableDurationSeconds ?? 0,
                                participant.status === "CONNECTED",
                              ),
                            )}{" "}
                            · {report.status.toLowerCase()}
                          </span>
                        ))}
                    <VoiceIndicator
                      session={voiceSessions.find(
                        ({ participantId }) => participantId === participant.id,
                      )}
                      speaking={
                        voice.view?.speaking.has(participant.id) ?? false
                      }
                      local={
                        participant.id === selfParticipantId ? voice.view : null
                      }
                      subscribed={
                        voice.view?.subscribedParticipantIds.has(
                          participant.id,
                        ) ?? false
                      }
                    />
                  </li>
                ))}
              </ul>
            </section>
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

const microphoneStatusLabel: Record<MicStatus, string> = {
  MUTED: "Mic muted",
  UNMUTED: "Mic unmuted",
  UNAVAILABLE: "Mic unavailable",
};

function VoiceIndicator({
  session,
  speaking,
  local,
  subscribed,
}: {
  session?: VoiceSession;
  speaking: boolean;
  local: VoiceView | null;
  subscribed: boolean;
}) {
  const status = local?.status ?? session?.status;
  const micStatus =
    local?.capture === "available"
      ? local.muted
        ? "MUTED"
        : "UNMUTED"
      : local?.capture === "unavailable"
        ? "UNAVAILABLE"
        : session?.micStatus;

  const micLabel = microphoneStatusLabel[micStatus ?? "UNAVAILABLE"];
  const MicIcon = micStatus === "UNMUTED" ? Mic : MicOff;
  const voiceLabel = participantVoiceLabel({
    status,
    local: local !== null,
    capture: local?.capture,
    published: local?.published,
    publicationId: session?.publicationId,
    subscribed,
  });

  return (
    <div className="participant-voice">
      <span
        className="participant-mic"
        data-active={micStatus === "UNMUTED"}
        title={micLabel}
      >
        <MicIcon size={15} aria-hidden="true" />
        <span className="sr-only">{micLabel}</span>
      </span>
      {voiceLabel && <span>{voiceLabel}</span>}
      {speaking && <span>Speaking</span>}
    </div>
  );
}
