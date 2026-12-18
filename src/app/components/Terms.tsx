import { Link } from "react-router";
import { LAST_UPDATED } from "./public-document";

/**
 * States the conditions for sharing content, host and viewer roles, and the
 * limits of a temporary watch party.
 */
export default function Terms() {
  return (
    <article className="public-document">
      <p className="eyebrow">Streamlocal / terms</p>
      <h1>Terms of use</h1>
      <p className="public-lead">
        These terms explain the rules for using Streamlocal. By creating or
        joining a room, you agree to them.
      </p>
      <p className="public-updated">Last updated: {LAST_UPDATED}</p>

      <h2>Acceptable use</h2>
      <p>
        Use Streamlocal lawfully and respectfully. Do not harass, threaten or
        abuse others. Do not share someone’s private information without
        permission, upload illegal content, bypass security checks, disrupt
        other rooms, or try to open rooms or media you were not admitted to.
        Share invitation links only with people you trust.
      </p>

      <h2>Copyright and content</h2>
      <p>
        You are responsible for the video, subtitles, chat messages and other
        content you share. Share only content you own or have the right to share
        with everyone in the room. The MIT License covers Streamlocal’s
        software. It does not grant rights to any video or other content shared
        in a room. If you believe content in a room infringes your rights, you
        can leave the room and, for a hosted deployment, contact its operator.
      </p>

      <h2>Rooms and hosting</h2>
      <p>
        Rooms are temporary. They expire automatically, and the host can end a
        room earlier. Only the current host can upload a video, control group
        playback, discard an unfinished upload or end the room. Viewers can
        control their own playback, sync with the host, chat, use voice and
        leave. Streamlocal has no extra moderation tools. If a room is
        unavailable, expired or full, you may not be able to join.
      </p>

      <h2>Service limitations</h2>
      <p>
        Streamlocal is provided as is, without warranties of any kind.
        Availability, playback, uploads, voice and chat are not guaranteed.
        Uploads depend on the host’s browser, device and connection. Playback
        depends on each participant’s browser. Keep your own copies of files you
        need. Streamlocal is not a backup service.
      </p>
      <p>
        The MIT License’s warranty disclaimer and limitation of liability apply
        to the software. Nothing in these terms limits rights that cannot be
        limited by law. Self-hosted deployments are run by their own operators
        and may use different limits.
      </p>

      <h2>Privacy</h2>
      <p>
        The <Link to="/privacy">privacy policy</Link> explains what people in a
        room and Cloudflare services can see, and how data is deleted. Do not
        share personal or sensitive information in rooms.
      </p>
    </article>
  );
}
