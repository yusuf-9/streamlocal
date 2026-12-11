import { useRef, useState } from "react";
import { useNavigate } from "react-router";
import { routes } from "@/app/config/routes";
import { useRoomDependencies } from "../../contexts/dependencies.context";
import { useRoomStore } from "../../contexts/store.context";
import useRoomSocket from "../../hooks/use-room-socket";
import useAudioConference from "../../hooks/use-audio-conference";
import useInviteLink from "../../hooks/use-invite-link";
import { roomConnectionLabel } from "../../messages";
import ChatPanel from "../chat-panel";
import VideoStage from "../video-stage";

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

  useRoomSocket();
  const voice = useAudioConference();

  if (!snapshot) return null;

  const leave = async () => {
    await api.leaveRoom(roomId).catch(() => undefined);
    reset();
    navigate(routes.home);
  };

  return (
    <main className="room-page" data-expanded={expanded ? "true" : "false"}>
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
          <button
            className="secondary-button copy-button"
            onClick={() => void invite.copy()}
          >
            {invite.copied ? "Link copied" : "Copy invite link"}
          </button>
          <button
            type="button"
            className="leave-room-button"
            onClick={() => leaveDialog.current?.showModal()}
          >
            Leave room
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
          </div>
        </section>
        <ChatPanel roomId={roomId} snapshot={snapshot} voice={voice} />
      </div>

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
