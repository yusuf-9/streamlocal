import { useNavigate } from "react-router";
import { routes } from "@/app/config/routes";
import { usePublicConfig } from "@/app/providers/public-config.context";
import StateCard from "@/common/components/state-card";
import { formatDuration } from "@/common/utils";
import useRoomEntry from "../../hooks/use-room-entry";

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
    micNote,
    name,
    setName,
    join,
    challengeContainer,
  } = useRoomEntry(roomId);
  const goHome = () => navigate(routes.home);

  if (!status && !notice) {
    return (
      <main className="center-state">
        <span className="spinner" />
        <p>Checking your invite…</p>
      </main>
    );
  }

  if (status?.kind === "full") {
    return (
      <StateCard
        icon={String(status.maxParticipants ?? config?.maxParticipants ?? 12)}
        eyebrow="Room full"
        title="Everyone’s here."
        actionLabel="Create your own room"
        onAction={goHome}
      >
        This room has reached its participant limit. Try again later or start
        another room.
      </StateCard>
    );
  }

  if (status?.kind === "expired") {
    return (
      <StateCard
        icon="⌛"
        eyebrow="Invite expired"
        title="This room has closed."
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
        <span className="spinner" />
        <p>Joining your room…</p>
      </main>
    );
  }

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
        <p className="eyebrow">You’re invited</p>
        <h1>Come on in.</h1>
        <p className="intro">
          Choose a name and check your microphone before joining.
        </p>
        <div className="room-meta">
          <span>
            {status?.participantCount ?? 0} /{" "}
            {status?.maxParticipants ?? config?.maxParticipants ?? "—"} here
          </span>
          <span>
            Room link expires{" "}
            {status?.expiresAt
              ? new Date(status.expiresAt).toLocaleString()
              : "soon"}
          </span>
        </div>

        <form onSubmit={join}>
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
          <div
            id="join-turnstile-widget"
            ref={challengeContainer}
            className="challenge-widget challenge-hidden"
            aria-live="polite"
          />
          <div className="mic-notice">
            <span aria-hidden="true">◉</span>
            <p>
              <strong>Microphone check</strong>
              <br />
              We’ll ask for permission when you join. Your mic won’t be shared
              in this phase.
            </p>
          </div>
          <p className="helper">Headphones are recommended to prevent echo.</p>
          {micNote && (
            <p className="inline-note" role="status">
              {micNote}
            </p>
          )}
          {notice && (
            <p className="error-note" role="alert">
              {notice.detail}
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
