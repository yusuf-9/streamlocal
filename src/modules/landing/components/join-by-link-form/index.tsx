import type { FormEvent } from "react";
import { useNavigation } from "@/app/contexts/navigation.context";
import { parseRoomId, routes } from "@/app/config/routes";
import type { Notice } from "@/common/models/notice";

type Props = {
  onNotice: (notice: Notice) => void;
};

export default function JoinByLinkForm({ onNotice }: Props) {
  const { navigate } = useNavigation();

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
    <form className="panel panel-secondary" onSubmit={submit}>
      <p className="eyebrow">Have an invite?</p>
      <h2>Join your friends.</h2>
      <label htmlFor="invite-link">Room link</label>
      <input
        id="invite-link"
        name="invite"
        type="url"
        placeholder="https://…/rooms/…"
        required
      />
      <button className="secondary-button" type="submit">
        Open invite link
      </button>
      <p className="helper">No account or download needed.</p>
    </form>
  );
}
