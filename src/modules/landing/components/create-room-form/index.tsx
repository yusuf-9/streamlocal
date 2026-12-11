import type { Notice } from "@/common/models/notice";
import useCreateRoom from "../../hooks/use-create-room";

type Props = {
  onNotice: (notice: Notice) => void;
};

export default function CreateRoomForm({ onNotice }: Props) {
  const { config, name, setName, busy, submit, challengeContainer } =
    useCreateRoom({ onNotice });

  return (
    <form className="panel form-stack" onSubmit={submit}>
      <div className="form-intro">
        <p className="eyebrow">Start a room</p>
        <h2>Bring your people together.</h2>
      </div>
      <div className="field">
        <label htmlFor="host-name">Your display name</label>
        <input
          id="host-name"
          name="name"
          autoComplete="nickname"
          maxLength={40}
          minLength={1}
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="What should we call you?"
          required
        />
      </div>
      <div
        id="turnstile-widget"
        ref={challengeContainer}
        className="challenge-widget challenge-hidden"
        aria-live="polite"
      />
      <button
        className="primary-button"
        type="submit"
        disabled={busy || !config}
      >
        {busy ? "Creating your room…" : "Create a room"}
      </button>
      <p className="helper">
        A quick security check helps keep rooms available.
      </p>
    </form>
  );
}
