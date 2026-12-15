import { useEffect, useState } from "react";
import { participantTime, videoTime } from "@/shared/media/playback";
import Button from "@/common/components/Button";
import type { VoiceView } from "../services/voice-connection";
import type { useVoiceConnection } from "../hooks/use-voice-connection";
import type { RoomSnapshot, VoiceSession } from "@/shared/contracts/domain";
import type { MicStatus, VoiceStatus } from "@/shared/contracts/voice";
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
          <span className={connected ? "room-connected" : undefined}>
            {connected ? "Room connected" : "Room reconnecting"}
          </span>
        </div>
        <div
          className={
            active ? "room-media-stack" : "room-media-stack room-media-waiting"
          }
        >
          {active ? (
            <section className="room-player" aria-label="Video">
              {video}
            </section>
          ) : null}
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
          {voice.view?.audioBlocked && (
            <Button onClick={voice.enableAudio}>Enable audio</Button>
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
                      participant.status === "DISCONNECTED"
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
                      {participant.id === room.hostParticipantId && (
                        <span className="participant-label">Host</span>
                      )}
                      {participant.id === selfParticipantId && (
                        <span className="participant-label">You</span>
                      )}
                    </div>
                    <span className="participant-status">
                      {participant.status === "CONNECTED"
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

const voiceStatusLabel: Record<VoiceStatus, string> = {
  FAILED: "Voice unavailable",
  RECONNECTING: "Voice reconnecting",
  CONNECTED: "Voice connected",
  CONNECTING: "Voice connecting",
};

function VoiceIndicator({
  session,
  speaking,
  local,
}: {
  session?: VoiceSession;
  speaking: boolean;
  local: VoiceView | null;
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

  return (
    <div className="participant-voice">
      <span>{microphoneStatusLabel[micStatus ?? "UNAVAILABLE"]}</span>
      {status && <span>{voiceStatusLabel[status]}</span>}
      {speaking && <span>Speaking</span>}
    </div>
  );
}

/**
 * Shows the authoritative room dates in the room toolbar.
 */
export function RoomInformation({ room }: { room: RoomSnapshot["room"] }) {
  return (
    <details className="room-information">
      <summary>Room information</summary>
      <div className="room-panel">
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
        <p>The room expires at the time shown above, even when it is empty.</p>
      </div>
    </details>
  );
}
