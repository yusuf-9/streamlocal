import { Link } from "react-router";
import type { PublicSettings } from "@/shared/config/settings";

const LAST_UPDATED = "19 December 2026";
const AUTHOR_URL = "https://github.com/yusuf-9";
const REPOSITORY_URL = "https://github.com/yusuf-9/streamlocal";

function formatBytes(bytes: number) {
  const gigabytes = bytes / 1_000_000_000;
  if (gigabytes >= 1)
    return `${Number.isInteger(gigabytes) ? gigabytes : gigabytes.toFixed(1)} GB`;
  const megabytes = bytes / 1_000_000;
  return `${Number.isInteger(megabytes) ? megabytes : megabytes.toFixed(1)} MB`;
}

function formatDuration(seconds: number) {
  if (seconds >= 3_600 && seconds % 3_600 === 0) {
    const hours = seconds / 3_600;
    return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  }
  if (seconds >= 60 && seconds % 60 === 0) {
    const minutes = seconds / 60;
    return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  }
  return `${seconds} ${seconds === 1 ? "second" : "seconds"}`;
}

/**
 * Explains why Streamlocal exists, who made it, and the limits compiled into
 * this deployment so self-hosted values never look like a universal promise.
 */
export function About({ settings }: { settings: PublicSettings }) {
  const ttl = formatDuration(settings.roomTtlSeconds);
  return (
    <article className="public-document">
      <p className="eyebrow">Streamlocal / about</p>
      <h1>About Streamlocal</h1>
      <p className="public-lead">
        Streamlocal is a simple way to watch a local video together, even when
        you are not in the same room. The picture stays as sharp as the original
        file, with no quality loss.
      </p>
      <p className="public-updated">Last updated: {LAST_UPDATED}</p>

      <h2>Why it exists</h2>
      <p>
        Watching a personal video with friends is still awkward. Screen sharing
        often looks worse than the file. Other tools ask everyone to own the
        same copy. Streamlocal keeps the night simple: one person hosts, the
        others open a link, and the video stays in its original quality.
      </p>
      <p>
        I built Streamlocal because I wanted movie nights to feel easy and
        private. No accounts. No public feed. Just a temporary room, a local
        file, and the people you invite.
      </p>

      <h2>How a room works</h2>
      <p>
        Create a room with a display name, then share the invitation. Friends
        join with their own names. You can chat and talk while the host picks a
        video. Only the host needs the file.
      </p>
      <p>
        The host chooses a local file and starts the upload. The browser copies
        the original video and audio without transcoding, then sends that stream
        to the room. Keep the host tab open while this happens. Playback starts
        when enough video is ready. The host’s play, pause and seek apply to
        everyone. Viewers can also pause, seek, or sync with the host.
      </p>

      <h2>No quality loss, by design</h2>
      <p>
        Streamlocal never re-encodes your video. The selected tracks are copied
        without transcoding, so playback keeps the original quality, resolution
        and frame rate. Unsupported files are rejected with an explanation
        rather than converted. Each browser still needs to play the chosen
        codecs. A browser that cannot play the video can still use chat and
        voice.
      </p>

      <h2>Room and file limits</h2>
      <ul className="public-list">
        <li>
          <strong>Participants:</strong> up to {settings.maxParticipants}{" "}
          participants per room, including people who briefly disconnect.
        </li>
        <li>
          <strong>Video:</strong> one video per room, up to{" "}
          {settings.maxUploadBytes.toLocaleString("en-US")} bytes (
          {formatBytes(settings.maxUploadBytes)}).
        </li>
        <li>
          <strong>Room lifetime:</strong> rooms expire {ttl} after creation,
          even when empty. The host can also end a room early. Refreshing this
          tab restores your session while the room still recognizes it; opening
          a new tab or rejoining after removal or expiry requires joining again.
        </li>
      </ul>
      <p>
        These limits belong to this deployment. A self-hosted instance may use
        different values.
      </p>

      <h2>About the author</h2>
      <p>
        Streamlocal is made by Yusuf. You can find me on{" "}
        <a href={AUTHOR_URL}>github.com/yusuf-9</a>. The project is open source
        under the MIT License. Visit{" "}
        <a href={REPOSITORY_URL}>Streamlocal on GitHub</a> to read the code,
        host your own instance, contribute or report an issue.
      </p>
      <p>
        Read the <Link to="/privacy">privacy policy</Link> for what people in a
        room can see, or the <Link to="/terms">terms of use</Link> for the rules
        of a watch party.
      </p>
    </article>
  );
}

/**
 * Explains room visibility, provider processing, browser storage and deletion
 * in plain language that still matches the Worker, Durable Object and browser
 * behaviour.
 */
export function Privacy() {
  return (
    <article className="public-document">
      <p className="eyebrow">Streamlocal / privacy</p>
      <h1>Privacy</h1>
      <p className="public-lead">
        Streamlocal is built for temporary, accountless watch parties. There is
        no advertising, analytics or third-party tracking in the product.
      </p>
      <p className="public-updated">Last updated: {LAST_UPDATED}</p>

      <h2>Who can see a room</h2>
      <p>
        People in the same room can see your display name, whether you are
        connected, your microphone state, whether you are speaking, your
        playback position, the shared video and subtitles, and the room chat.
        Anyone with the invitation link can ask to join while the room is open
        and has space. Share the link only with people you trust.
      </p>
      <p>
        Leaving does not delete messages you already sent. Your name stays on
        those messages until the room closes.
      </p>

      <h2>What the service handles</h2>
      <p>
        Streamlocal runs on Cloudflare. Room details, membership, chat and
        playback state are stored for that room. Uploaded video segments and
        subtitles are stored privately. Cloudflare Turnstile checks room
        creation and joining. Voice audio travels through Cloudflare Realtime
        and is not recorded by Streamlocal. Cloudflare may process network
        information such as IP addresses to run and protect the service. The
        room database does not store IP addresses, fingerprints or passwords.
      </p>

      <h2>What stays in your browser</h2>
      <p>
        Your room admission credential is kept in this tab’s sessionStorage so a
        refresh can restore the same participant. It is not saved to
        localStorage or cookies. It is cleared when you leave, the room closes,
        the session is rejected or the tab closes. If sessionStorage is
        unavailable, the credential stays only in page memory. A new tab needs a
        new join. Only your theme preference is saved across visits, under the
        localStorage key streamlocal.theme. Video files are processed in the
        host’s browser. Chat drafts stay in the open page.
      </p>

      <h2>Retention and deletion</h2>
      <p>
        A room closes when the host ends it or when its lifetime expires, 24
        hours by default. Closure stops the room and starts deletion of room
        records, chat, video and subtitles. Deletion can take a little longer
        than closing the page, because failed cleanup is retried and late
        uploads are swept. Old media links may keep working until they expire or
        the files are removed. Discarding an unfinished upload also deletes that
        media.
      </p>
      <p>
        If you use a self-hosted Streamlocal deployment, that operator controls
        the Cloudflare account and retention. This policy describes how the
        application itself works.
      </p>

      <h2>Your choices</h2>
      <p>
        Choose a display name that does not reveal personal information. Keep
        invitations private. You can join without a microphone and still watch,
        listen and chat. Rooms are temporary. After they close, deleted data
        cannot be recovered.
      </p>
    </article>
  );
}

/**
 * States the conditions for sharing content, host and viewer roles, and the
 * limits of a temporary watch party.
 */
export function Terms() {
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
