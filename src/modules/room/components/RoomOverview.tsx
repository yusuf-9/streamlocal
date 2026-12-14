import type { RoomSnapshot } from "@/shared/contracts/domain";
import ChatPanel from "./ChatPanel";

interface Props {
  snapshot: RoomSnapshot;
  capacity: number;
  connected: boolean;
  chatMaxLength: number;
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
  capacity,
  connected,
  chatMaxLength,
  sendChat,
}: Props) {
  const { room, participants, selfParticipantId } = snapshot;
  const host = participants.find(({ id }) => id === room.hostParticipantId);
  const guests = participants
    .filter(({ id }) => id !== room.hostParticipantId)
    .sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id));
  const ordered = host ? [host, ...guests] : guests;
  return (
    <div className="room-main">
      <section className="room-panel room-waiting" aria-label="Video">
        <p>Waiting for video</p>
      </section>
      <section className="room-panel" aria-labelledby="participants-heading">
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
              <div>
                <strong>{participant.displayName}</strong>
                {participant.id === room.hostParticipantId && (
                  <span className="participant-label">Host</span>
                )}
                {participant.id === selfParticipantId && (
                  <span className="participant-label">You</span>
                )}
              </div>
              <span>
                {participant.status === "CONNECTED"
                  ? "Connected"
                  : "Reconnecting"}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <details className="room-panel">
        <summary>Room information</summary>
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
      </details>
      <ChatPanel
        snapshot={snapshot}
        connected={connected}
        maxLength={chatMaxLength}
        sendChat={sendChat}
      />
    </div>
  );
}
