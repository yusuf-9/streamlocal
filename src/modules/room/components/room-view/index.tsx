import { useRef, useState } from "react";
import { useNavigate } from "react-router";
import { routes } from "@/app/config/routes";
import { useRoomDependencies } from "../../contexts/dependencies.context";
import { useRoomStore } from "../../contexts/store.context";
import useRoomSocket from "../../hooks/use-room-socket";
import useAudioConference from "../../hooks/use-audio-conference";
import useInviteLink from "../../hooks/use-invite-link";
import { roomConnectionLabel } from "../../messages";
import { personStatusLabel } from "../../person-status";
import ChatPanel from "../chat-panel";
import VideoStage from "../video-stage";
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
  const leaveDialog = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [volumeFor, setVolumeFor] = useState<string | null>(null);

  useRoomSocket();
  const voice = useAudioConference();

  if (!snapshot) return null;

  const isHost = snapshot.selfParticipantId === snapshot.hostParticipantId;
  const voiceLabel = voice.micDenied
    ? ""
    : voice.micPublished
      ? voice.muted
        ? "You are muted."
        : "You are live."
      : "Joining the call.";

  const leave = async () => {
    await api.leaveRoom(roomId).catch(() => undefined);
    reset();
    navigate(routes.home);
  };

  return (
    <main className="room-page" data-expanded={expanded ? "true" : "false"}>
      <header className="room-topbar">
        <div className="room-identity">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              S
            </span>
            <span>streamlocal</span>
          </div>
          <p className="room-summary">
            {isHost
              ? "You are the host. Friends can join the voice call without your video file."
              : "You’re in the voice call."}{" "}
            <span>Deleted {new Date(snapshot.expiresAt).toLocaleString()}</span>
          </p>
        </div>
        <div className="room-actions">
          <span className="connection">
            <i className={connection === "connected" ? "online" : ""} />
            {roomConnectionLabel[connection]}
          </span>
          <div className="avatar-stack">
            {snapshot.participants.map((participant) => {
              const label = `${participant.displayName}${
                participant.id === snapshot.selfParticipantId ? " (you)" : ""
              }. ${personStatusLabel(participant)}`;
              const remote =
                participant.id !== snapshot.selfParticipantId &&
                Boolean(participant.audioSessionId);
              return (
                <div className="stack-avatar-wrap" key={participant.id}>
                  <button
                    type="button"
                    className={
                      participant.isSpeaking
                        ? "stack-avatar is-speaking"
                        : "stack-avatar"
                    }
                    data-tooltip={label}
                    aria-label={label}
                    aria-expanded={volumeFor === participant.id}
                    onClick={() =>
                      setVolumeFor((current) =>
                        remote && current !== participant.id
                          ? participant.id
                          : null,
                      )
                    }
                  >
                    {participant.displayName.slice(0, 1).toUpperCase()}
                  </button>
                  {volumeFor === participant.id && remote && (
                    <label className="avatar-volume">
                      Voice
                      <input
                        aria-label={`Voice volume for ${participant.displayName}`}
                        type="range"
                        min="0"
                        max="1"
                        step="0.05"
                        value={voice.volumes[participant.id] ?? 1}
                        onChange={(event) =>
                          voice.setVolume(
                            participant.id,
                            Number(event.target.value),
                          )
                        }
                      />
                    </label>
                  )}
                </div>
              );
            })}
          </div>
          <button
            className="secondary-button copy-button"
            onClick={() => void invite.copy()}
          >
            {invite.copied ? "Link copied" : "Copy invite link"}
          </button>
        </div>
      </header>

      <div className="room-shell">
        <section className="room-stage" aria-label="Video">
          <button
            type="button"
            className="icon-button enlarge-button"
            data-tooltip={expanded ? "Show chat" : "Enlarge video"}
            aria-label={expanded ? "Show chat" : "Enlarge video"}
            aria-pressed={expanded}
            onClick={() => setExpanded((current) => !current)}
          >
            {expanded ? <CollapseIcon /> : <ExpandIcon />}
          </button>
          <div className="stage-surface video-stage-surface">
            <VideoStage roomId={roomId} />
            {voiceLabel && <p className="stage-state">{voiceLabel}</p>}
          </div>
        </section>
        <ChatPanel roomId={roomId} />
      </div>

      <footer className="room-dock">
        <VoiceControls voice={voice}>
          <button
            type="button"
            className="icon-button"
            data-tooltip="Leave room"
            aria-label="Leave room"
            onClick={() => leaveDialog.current?.showModal()}
          >
            <LeaveIcon />
          </button>
        </VoiceControls>
      </footer>

      <dialog
        ref={leaveDialog}
        className="leave-dialog"
        onClose={(event) => {
          if (event.currentTarget.returnValue === "leave") void leave();
        }}
      >
        <form method="dialog">
          <h2>Leave this room?</h2>
          <p>You will disconnect from the voice call and the room.</p>
          <div className="leave-dialog-actions">
            <button className="secondary-button" value="stay">
              Stay
            </button>
            <button className="primary-button" value="leave">
              Leave
            </button>
          </div>
        </form>
      </dialog>
    </main>
  );
}

function ExpandIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CollapseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function LeaveIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M10 7V5H5v14h5v-2M10 12h9M16 9l4 3-4 3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
