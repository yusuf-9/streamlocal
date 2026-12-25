import UsageTotals from "./UsageTotals";
import movieNight from "@/assets/movie-night.svg";
import { useState } from "react";
import { ArrowRight, Link2, LogIn, Plus } from "lucide-react";
import { useNavigate } from "react-router";
import AdmissionForm from "@/common/components/AdmissionForm";
import Button from "@/common/components/Button";
import { uuidSchema } from "@/shared/contracts/domain";
import { roomPath, ROOM_PATH_PATTERN } from "@/shared/contracts/paths";

export default function Landing({ siteKey }: { siteKey: string | null }) {
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);
  const [link, setLink] = useState("");
  const [invalid, setInvalid] = useState(false);

  function openInvitation(candidate: string): void {
    const path = URL.canParse(candidate)
      ? new URL(candidate).pathname
      : candidate;
    const id = ROOM_PATH_PATTERN.exec(path)?.[1];
    const parsed = uuidSchema.safeParse(id);
    if (!parsed.success) {
      setInvalid(true);
      return;
    }
    navigate(roomPath(parsed.data.toLowerCase()));
  }

  return (
    <div className="landing-hero">
      <section className="landing-story">
        <p className="eyebrow">Stream local video with no quality loss</p>
        <h1>
          Play your video
          <br /> <em>together.</em>
        </h1>
        <p className="landing-intro">
          Watch a video from your own device with friends, in the same quality
          as the original file. Only the host needs the video. Everyone else
          just opens the invite link. No account, no quality loss.
        </p>
        <img
          className="landing-art"
          src={movieNight}
          width="540"
          height="410"
          alt="Three friends on a couch facing a video screen"
        />
      </section>
      <section className="landing-entry" aria-labelledby="entry-heading">
        <h2 id="entry-heading">Get started</h2>
        <p>Host a watch party or join one with a link.</p>
        <div className="entry-switch" role="group" aria-label="Room action">
          <Button aria-pressed={!joining} onClick={() => setJoining(false)}>
            <Plus size={18} aria-hidden="true" /> New room
          </Button>
          <Button
            disabled={creating}
            aria-pressed={joining}
            onClick={() => setJoining(true)}
          >
            <LogIn size={18} aria-hidden="true" /> Join room
          </Button>
        </div>
        <div hidden={joining}>
          <AdmissionForm
            siteKey={siteKey}
            onPendingChange={setCreating}
            admitted={({ roomId }) => navigate(roomPath(roomId))}
          />
        </div>
        <div hidden={!joining}>
          <form
            className="room-link-form"
            onSubmit={(event) => {
              event.preventDefault();
              openInvitation(link.trim());
            }}
          >
            <div className="entry-field">
              <label htmlFor="invite">Room invitation</label>
              <div className="entry-input">
                <Link2 size={18} aria-hidden="true" />
                <input
                  id="invite"
                  value={link}
                  onChange={(event) => {
                    setLink(event.target.value);
                    setInvalid(false);
                  }}
                  placeholder="Paste invitation link"
                  inputMode="url"
                  required
                  aria-invalid={invalid}
                  aria-describedby={invalid ? "invite-error" : "invite-hint"}
                />
              </div>
              {invalid ? (
                <p className="form-error" role="alert" id="invite-error">
                  Enter a valid Streamlocal room link.
                </p>
              ) : (
                <p className="form-hint" id="invite-hint">
                  You’ll choose your display name on the next page.
                </p>
              )}
            </div>
            <Button className="button-primary" type="submit">
              Open invitation <ArrowRight size={18} aria-hidden="true" />
            </Button>
          </form>
        </div>
      </section>
      <div className="landing-totals-slot">
        <UsageTotals />
      </div>
    </div>
  );
}
