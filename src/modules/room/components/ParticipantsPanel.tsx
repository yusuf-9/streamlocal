import { participantTime, videoTime } from "@/shared/media/playback";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import type { useVoiceConnection } from "../hooks/use-voice-connection";
import { orderParticipants } from "../participant-order";
import VoiceIndicator from "./VoiceIndicator";

interface Props {
  snapshot: RoomSnapshot;
  capacity: number;
  connected: boolean;
  now: number;
  voice: ReturnType<typeof useVoiceConnection>;
}

/**
 * Lists reserved membership with host-first ordering, connection state and
 * live playback or voice labels for the current room snapshot.
 */
export default function ParticipantsPanel({
  snapshot,
  capacity,
  connected,
  now,
  voice,
}: Props) {
  const { room, participants, selfParticipantId, voiceSessions } = snapshot;
  const ordered = orderParticipants(participants, room.hostParticipantId);
  const active = snapshot.playback.status !== "IDLE";

  return (
    <section
      className="room-panel participants-panel"
      aria-labelledby="participants-heading"
    >
      <h2 id="participants-heading">
        Participants ({participants.length}/{capacity})
      </h2>
      <ul className="participant-list">
        {ordered.map((participant) => {
          const reconnecting =
            participant.status === "DISCONNECTED" ||
            (participant.id === selfParticipantId && !connected);
          return (
            <li
              key={participant.id}
              className={reconnecting ? "participant-reconnecting" : undefined}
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
                  {participant.id === selfParticipantId && <span>You</span>}
                </div>
              </div>
              <span
                className="participant-status"
                title={
                  reconnecting
                    ? "Disconnected. Waiting to reconnect."
                    : undefined
                }
              >
                {participant.status === "CONNECTED" && !reconnecting
                  ? "Connected"
                  : "Reconnecting"}
              </span>
              {active &&
                snapshot.participantPlaybacks
                  .filter((report) => report.participantId === participant.id)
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
                speaking={voice.view?.speaking.has(participant.id) ?? false}
                local={participant.id === selfParticipantId ? voice.view : null}
                subscribed={
                  voice.view?.subscribedParticipantIds.has(participant.id) ??
                  false
                }
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
