import { useNavigate } from "react-router";
import { routes } from "@/app/config/routes";
import { usePublicConfig } from "@/app/providers/public-config.context";
import StateCard from "@/common/components/state-card";
import { formatDuration } from "@/common/utils";
import useRoomEntry from "../../hooks/use-room-entry";
import { useErrorToast } from "../../hooks/use-error-toast";
import MicLevel from "../mic-level";

type Props = {
  roomId: string;
};

export default function RoomEntry({ roomId }: Props) {
  const navigate = useNavigate();
  const config = usePublicConfig();
  const {
    status,
    notice,
    busy,
    name,
    setName,
    join,
    challengeContainer,
    previewStream,
    listenerHelp,
  } = useRoomEntry(roomId);
  const goHome = () => navigate(routes.home);
  useErrorToast(
    status?.kind === "active" && notice
      ? `${notice.title}. ${notice.detail}`
      : "",
  );

  if (!status && !notice) {
    return (
      <main className="center-state">
        <div className="state-card state-pending" role="status">
          <span className="spinner" />
          <p>Checking your invite…</p>
        </div>
      </main>
    );
  }

  if (status?.kind === "full") {
    return (
      <StateCard
        icon={String(status.maxParticipants)}
        eyebrow="Room full"
        title="Everyone’s here."
        actionLabel="Create your own room"
        onAction={goHome}
      >
        This room holds {status.maxParticipants} people and it is full. Try
        again when someone leaves, or start another room.
      </StateCard>
    );
  }

  if (status?.kind === "expired") {
    return (
      <StateCard
        icon="⌛"
        eyebrow="Invite expired"
        title="This room has expired."
        actionLabel="Create your own room"
        onAction={goHome}
      >
        Rooms and their content are removed after{" "}
        {formatDuration(config?.roomTtlSeconds)}. Ask your friend for a new
        invite or start another room.
      </StateCard>
    );
  }

  if (notice && !status) {
    return (
      <StateCard
        eyebrow="Invite issue"
        title={notice.title}
        actionLabel="Back to Streamlocal"
        onAction={goHome}
      >
        {notice.detail}
      </StateCard>
    );
  }

  if (status?.kind === "joined") {
    return (
      <main className="center-state">
        <div className="state-card state-pending" role="status">
          <span className="spinner" />
          <p>Joining your room…</p>
        </div>
      </main>
    );
  }

  if (!status || status.kind !== "active") return null;

  return (
    <main className="page-shell room-entry-shell">
      <header className="brand">
        <button
          className="back-button"
          onClick={goHome}
          aria-label="Back to home"
        >
          ←
        </button>
        <span className="brand-mark" aria-hidden="true">
          S
        </span>
        <span>streamlocal</span>
      </header>

      <section className="join-card panel">
        <div className="form-intro">
          <p className="eyebrow">You’re invited</p>
          <h1>Come on in.</h1>
          <p className="intro">You will be live when you join.</p>
        </div>
        <div className="room-meta">
          <span>
            {status.participantCount} / {status.maxParticipants} here
          </span>
          <span>
            Room link expires {new Date(status.expiresAt).toLocaleString()}
          </span>
        </div>

        <form className="form-stack" onSubmit={join}>
          <div className="field">
            <label htmlFor="viewer-name">Your display name</label>
            <input
              id="viewer-name"
              autoComplete="nickname"
              maxLength={40}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="What should we call you?"
              required
            />
          </div>
          <div
            id="join-turnstile-widget"
            ref={challengeContainer}
            className="challenge-widget challenge-hidden"
            aria-live="polite"
          />
          <MicLevel stream={previewStream} />
          <p className="helper">Headphones are recommended to prevent echo.</p>
          {listenerHelp && (
            <p className="listener-warning" role="status">
              <strong>You will join as a listener.</strong>
              <span>
                Allow the microphone in your browser’s site settings, then join
                again if you want to talk. You can still listen without it.
              </span>
            </p>
          )}
          <button className="primary-button" type="submit" disabled={busy}>
            {busy ? "Joining room…" : "Join room"}
          </button>
        </form>
      </section>
    </main>
  );
}
