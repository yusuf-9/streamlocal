import { useNavigate } from "react-router";
import { routes } from "@/app/config/routes";
import { useRoomDependencies } from "../../contexts/dependencies.context";
import { useRoomStore } from "../../contexts/store.context";
import useRoomSocket from "../../hooks/use-room-socket";
import useAudioConference from "../../hooks/use-audio-conference";
import useInviteLink from "../../hooks/use-invite-link";
import { roomConnectionLabel } from "../../messages";
import PersonRow from "../person-row";
import ChatPanel from "../chat-panel";
import VoiceControls from "../voice-controls";

type Props = {
  roomId: string;
};

export default function RoomView({ roomId }: Props) {
  const snapshot = useRoomStore((state) => state.snapshot);
  const connection = useRoomStore((state) => state.connection);
  const reset = useRoomStore((state) => state.reset);
  const { api } = useRoomDependencies();
  const navigate = useNavigate();
  const invite = useInviteLink(snapshot?.roomId ?? roomId);

  useRoomSocket();
  const voice = useAudioConference();

  if (!snapshot) return null;

  const isHost = snapshot.selfParticipantId === snapshot.hostParticipantId;

  const leave = async () => {
    await api.leaveRoom(roomId).catch(() => undefined);
    reset();
    navigate(routes.home);
  };

  return (
    <main className="room-page">
      <header className="room-topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            S
          </span>
          <span>streamlocal</span>
        </div>
        <div className="room-actions">
          <span className="connection">
            <i className={connection === "connected" ? "online" : ""} />
            {roomConnectionLabel[connection]}
          </span>
          <button className="text-button" onClick={() => void leave()}>
            Leave room
          </button>
        </div>
      </header>

      <section className="room-content">
        <div className="room-heading">
          <div>
            <p className="eyebrow">
              {isHost ? "Your room" : "Watch party room"}
            </p>
            <h1>{isHost ? "Room is ready." : "You’re in."}</h1>
            <p className="intro">
              {isHost
                ? "Share the invite and gather everyone here."
                : "You’ve joined the room. Your friends will appear here."}
            </p>
          </div>
          <button
            className="secondary-button copy-button"
            onClick={() => void invite.copy()}
          >
            {invite.copied ? "Link copied" : "Copy invite link"}
          </button>
        </div>

        <div className="room-layout">
          <section className="panel room-main-panel">
            <div className="empty-stage">
              <span className="stage-mark">S</span>
              <p className="eyebrow">Room ready</p>
              <h2>The good part starts together.</h2>
              <p>
                Shared video and voice controls will appear here in the next
                phases.
              </p>
            </div>
            <div className="room-expiry">
              This room is deleted on{" "}
              <strong>{new Date(snapshot.expiresAt).toLocaleString()}</strong>
            </div>
          </section>

          <aside className="panel people-panel">
            <div className="people-title">
              <div>
                <p className="eyebrow">In the room</p>
                <h2>People</h2>
              </div>
              <span className="count-pill">
                {snapshot.participants.length} / {snapshot.maxParticipants}
              </span>
            </div>
            <VoiceControls voice={voice} />
            <ul className="people-list">
              {snapshot.participants.map((participant) => (
                <PersonRow
                  key={participant.id}
                  participant={participant}
                  self={participant.id === snapshot.selfParticipantId}
                  volume={voice.volumes[participant.id] ?? 1}
                  onVolumeChange={(volume) =>
                    voice.setVolume(participant.id, volume)
                  }
                />
              ))}
            </ul>
            <p className="listener-note">Headphones are recommended.</p>
          </aside>
        </div>
        <ChatPanel roomId={roomId} />
      </section>
    </main>
  );
}
