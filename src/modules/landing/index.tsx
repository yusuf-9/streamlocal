import movieNight from "@/assets/movie-night.svg";
import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { useNavigate } from "react-router";
import AdmissionForm from "@/common/components/AdmissionForm";
import Button from "@/common/components/Button";
import { uuidSchema } from "@/shared/contracts/domain";
import { roomPath, ROOM_PATH_PATTERN } from "@/shared/contracts/paths";

export default function Landing({ siteKey }: { siteKey: string | null }) {
  const navigate = useNavigate();
  const [link, setLink] = useState("");
  const [invalid, setInvalid] = useState(false);
  return (
    <>
      <section className="landing-hero">
        <div>
          <p className="eyebrow">Local video streaming · No quality loss</p>
          <h1>
            Play your video
            <br /> <em>together.</em>
          </h1>
          <p className="landing-intro">
            Watch a video from your own device with friends, in the same quality
            as the original file. Only the host needs the video. Everyone else
            just opens the invite link. No account, no quality loss.
          </p>
        </div>
        <img
          className="landing-art"
          src={movieNight}
          width="540"
          height="410"
          alt="Three friends on a couch facing a video screen"
        />
      </section>
      <div className="landing-entry">
        <section aria-labelledby="create-room-heading">
          <h2 id="create-room-heading">Host a watch party</h2>
          <p>
            Choose a display name, open a private room, then pick a video from
            your device.
          </p>
          <AdmissionForm
            siteKey={siteKey}
            admitted={({ roomId }) => navigate(roomPath(roomId))}
          />
        </section>
        <section aria-labelledby="invited-heading">
          <h2 id="invited-heading">Join with a link</h2>
          <p>
            Paste the invite you received. You’ll pick a display name, then
            watch together in the original quality.
          </p>
          <form
            className="room-link-form"
            onSubmit={(event) => {
              event.preventDefault();
              const candidate = URL.canParse(link.trim())
                ? new URL(link.trim()).pathname
                : link.trim();
              const id = ROOM_PATH_PATTERN.exec(candidate)?.[1];
              const parsed = uuidSchema.safeParse(id);
              if (!parsed.success) {
                setInvalid(true);
                return;
              }
              navigate(roomPath(parsed.data.toLowerCase()));
            }}
          >
            <label className="sr-only" htmlFor="invite">
              Room invitation
            </label>
            <div className="form-input-row">
              <input
                id="invite"
                value={link}
                onChange={(event) => {
                  setLink(event.target.value);
                  setInvalid(false);
                }}
                placeholder="Streamlocal invitation URL"
                required
                aria-invalid={invalid}
                aria-describedby={invalid ? "invite-error" : undefined}
              />
              <Button type="submit">
                Open invitation <ArrowRight size={16} aria-hidden="true" />
              </Button>
            </div>
            {invalid && (
              <p className="form-error" role="alert" id="invite-error">
                Enter a valid Streamlocal room link.
              </p>
            )}
          </form>
        </section>
      </div>
      <ul className="landing-features">
        <li>
          <span aria-hidden="true">✓ </span>Stream local video with no quality
          loss
        </li>
        <li>
          <span aria-hidden="true">✓ </span>Friends do not need the file
        </li>
        <li>
          <span aria-hidden="true">✓ </span>Private rooms, no sign-up
        </li>
        <li>
          <span aria-hidden="true">✓ </span>Chat and voice built in
        </li>
      </ul>
    </>
  );
}
