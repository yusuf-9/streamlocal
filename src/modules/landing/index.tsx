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
            Stream a video from your device in a private watch room — with its
            original quality intact. Streamlocal stream-copies your video and
            audio without transcoding, so everyone watches without any quality
            loss. No account, no public upload and no permanent library.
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
            Pick a display name to open a temporary room, then choose a local
            video to stream in its original quality.
          </p>
          <AdmissionForm
            siteKey={siteKey}
            admitted={({ roomId }) => navigate(roomPath(roomId))}
          />
        </section>
        <section aria-labelledby="invited-heading">
          <h2 id="invited-heading">Join with a link</h2>
          <p>
            Paste the invitation you received from someone in the room. You’ll
            choose a display name next, then watch the host’s video without any
            quality loss.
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
              <p role="alert" id="invite-error">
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
          <span aria-hidden="true">✓ </span>Host controls playback; everyone
          stays in sync
        </li>
        <li>
          <span aria-hidden="true">✓ </span>Private, temporary rooms — no
          sign-up
        </li>
        <li>
          <span aria-hidden="true">✓ </span>Chat and voice built in
        </li>
      </ul>
    </>
  );
}
