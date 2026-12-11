import type { FormEvent } from "react";
import { useNavigate } from "react-router";
import { parseRoomId, routes } from "@/app/config/routes";
import type { Notice } from "@/common/models/notice";

type Props = {
  onNotice: (notice: Notice) => void;
};

export default function JoinByLinkForm({ onNotice }: Props) {
  const navigate = useNavigate();

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = String(form.get("invite") ?? "").trim();

    try {
      const url = new URL(value, window.location.origin);
      const roomId = parseRoomId(url.pathname);
      if (url.origin !== window.location.origin || !roomId) throw new Error();
      navigate(routes.room(roomId));
    } catch {
      onNotice({
        title: "That invite link is invalid",
        detail: "Paste a Streamlocal room link to continue.",
      });
    }
  };

  return (
    <form className="panel panel-secondary form-stack" onSubmit={submit}>
      <div className="form-intro">
        <p className="eyebrow">Have an invite?</p>
        <h2>Join your friends.</h2>
      </div>
      <div className="field">
        <label htmlFor="invite-link">Room link</label>
        <input
          id="invite-link"
          name="invite"
          type="url"
          placeholder="https://…/rooms/…"
          required
        />
      </div>
      <button className="secondary-button" type="submit">
        Open invite link
      </button>
      <p className="helper">No account or download needed.</p>
    </form>
  );
}
