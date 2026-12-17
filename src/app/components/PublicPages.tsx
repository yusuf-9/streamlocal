import { Link } from "react-router";
import type { PublicSettings } from "@/shared/config/settings";

const LAST_UPDATED = "18 December 2026";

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
 * Describes what a Streamlocal room does and the limits compiled into this
 * deployment so self-hosted limits never look like a universal promise.
 */
export function About({ settings }: { settings: PublicSettings }) {
  const ttl = formatDuration(settings.roomTtlSeconds);
  return (
    <article className="public-document">
      <p className="eyebrow">Streamlocal / about</p>
      <h1>About Streamlocal</h1>
      <p className="public-lead">
        Streamlocal streams local video files to a private, temporary watch
        party without any quality loss. Only the host needs the file: their
        browser stream-copies the original video and audio without transcoding,
        and everyone else watches together from one invitation link.
      </p>
      <p className="public-updated">Last updated: {LAST_UPDATED}</p>

      <h2>How a room works</h2>
      <p>
        Create a room with a display name and complete the browser check, then
        share the invitation link. Anyone with the link can request entry with
        their own display name. There are no accounts, profiles or passwords,
        and you can chat and talk by voice while the host chooses a video.
      </p>
      <p>
        The host selects a local file, confirms the video, audio and optional
        subtitle tracks, and starts the upload. Their browser stream-copies
        those tracks into HLS segments and uploads them directly. Keep the host
        tab open and in the foreground: processing and uploading run in that
        browser, and refreshing or closing the tab interrupts the original
        participant’s in-progress upload. Playback starts automatically for
        everyone once enough video is available, and the host’s play, pause and
        seek controls apply to the whole room. Viewers can pause, seek and
        adjust their own playback, and use Sync with host to catch up.
      </p>

      <h2>No quality loss, by design</h2>
      <p>
        Streamlocal never re-encodes your video. The selected video and audio
        tracks are copied without transcoding into HLS segments, so playback
        keeps the original encoded quality, resolution and frame rate with no
        quality loss. Files are checked before upload; unsupported containers or
        codecs are rejected with an explanation rather than converted. Playback
        uses HLS.js and depends on the codecs each browser can decode. A browser
        that cannot play the selected video can still use chat and voice. Large
        files can also exhaust device memory during processing.
      </p>

      <h2>Room and file limits</h2>
      <ul className="public-list">
        <li>
          <strong>Participants:</strong> up to {settings.maxParticipants}{" "}
          participants per room, including the host and disconnected
          participants within the reconnection grace period.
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
        These limits are compiled into this deployment and may differ on
        self-hosted instances.
      </p>

      <h2>Open source</h2>
      <p>
        Streamlocal is available under the MIT License. Visit{" "}
        <a href="https://github.com/yusuf-9/streamlocal">
          Streamlocal on GitHub
        </a>{" "}
        to read the code, host your own instance, contribute or report an issue.
        Read the <Link to="/privacy">privacy policy</Link> for what room
        participants and Cloudflare services can see, or the{" "}
        <Link to="/terms">terms of use</Link> for acceptable use and service
        limits.
      </p>
    </article>
  );
}

/**
 * Explains room visibility, provider processing, browser storage and deletion
 * using the behaviour implemented by the Worker, Durable Object and browser.
 */
export function Privacy() {
  return (
    <article className="public-document">
      <p className="eyebrow">Streamlocal / privacy</p>
      <h1>Privacy</h1>
      <p className="public-lead">
        Streamlocal is built to keep watch parties temporary and accountless.
        You do not need an account, and Streamlocal does not include
        advertising, analytics or third-party tracking.
      </p>
      <p className="public-updated">Last updated: {LAST_UPDATED}</p>

      <h2>What room participants can see</h2>
      <p>
        People admitted to the same room can see your display name, connection
        status, microphone status and whether you are speaking, your playback
        position and status, the shared video and any subtitles, and the room
        chat history. The host can upload a video and control group playback;
        every participant can copy the invitation, chat, use voice and leave.
        Keep the invitation link private: anyone who has it can request entry
        while the room is open and has capacity.
      </p>
      <p>
        Leaving does not erase messages you already sent. Your historical chat
        attribution remains in the room history for other participants until the
        room closes.
      </p>

      <h2>What the service handles</h2>
      <p>
        Streamlocal runs on Cloudflare. The application Worker and one room
        Durable Object store room metadata, membership, chat messages and
        playback state in SQLite; uploaded HLS segments, playlists and subtitles
        are stored in a private R2 bucket. Cloudflare Turnstile verifies room
        creation and admission. Voice audio travels directly between
        participants’ browsers and Cloudflare Realtime SFU/TURN; voice is not
        recorded by Streamlocal. Cloudflare services process network information
        such as IP addresses as part of running, protecting and delivering the
        service. The room database does not store IP addresses, fingerprints or
        passwords, and signed storage URLs are issued temporarily rather than
        persisted.
      </p>

      <h2>What stays in your browser</h2>
      <p>
        Your room admission credential is kept in this tab’s sessionStorage
        under the key <code>streamlocal.room.&lt;roomId&gt;</code> so refreshing
        the page can verify your membership and reconnect as the same
        participant. It is not saved to localStorage or cookies, and it is
        cleared when you leave, the room closes, the session is rejected or the
        tab closes; if sessionStorage is unavailable, it stays only in page
        memory. Opening a new tab or reopening the page requires joining again.
        Only your theme preference is saved across sessions on this device under
        the localStorage key streamlocal.theme; choosing System returns to your
        device’s light or dark preference. Video files are processed in the
        host’s browser, and chat drafts and local playback state exist only in
        the open page.
      </p>

      <h2>Retention and deletion</h2>
      <p>
        A room closes when the host ends it or when its configured lifetime
        expires (24 hours by default, even if the room is empty). Closure stops
        uploads, playback and voice and starts deletion of room records, chat,
        uploaded media and subtitles. Storage deletion can take longer than
        closing the page because cleanup retries failed deletions and removes
        media from outstanding upload requests; a delayed sweep covers recently
        issued upload links, and the storage bucket lifecycle rule removes late
        writes. Previously issued signed media links may continue to work until
        they expire or the object is removed. Discarding an incomplete upload
        also deletes its media and resets playback, while keeping chat and
        voice.
      </p>
      <p>
        If you use a self-hosted Streamlocal deployment, its operator controls
        the Cloudflare account, configuration and retention. This policy
        describes how the application features work.
      </p>

      <h2>Your choices</h2>
      <p>
        Choose a display name that does not reveal personal information. Keep
        invitations private. Disable or avoid your microphone if you do not want
        to share voice; you can still listen, watch and chat. Because rooms are
        temporary and accountless, explicitly leaving or closing the tab ends
        your current session; rejoining after departure requires admission again
        while the room remains open, and deleted room data cannot be recovered.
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
        These terms describe the rules for using Streamlocal and the limits of
        the service. By creating or joining a room, you agree to them.
      </p>
      <p className="public-updated">Last updated: {LAST_UPDATED}</p>

      <h2>Acceptable use</h2>
      <p>
        Use Streamlocal lawfully and respectfully. Do not harass, threaten or
        abuse others; share someone’s private information without permission;
        upload or share illegal content; bypass access controls, security checks
        or capacity limits; disrupt the service or other people’s rooms; or
        attempt to access rooms or media you were not admitted to. Anyone with
        the invitation link can request entry while the room is open and has
        capacity, so share it only with people you trust. Hosts and participants
        can end or leave a room at any time.
      </p>

      <h2>Copyright and content</h2>
      <p>
        You are responsible for the video, subtitles, chat messages and other
        content you share. Share only content you own or have permission or a
        legal right to distribute to everyone in the room. The MIT License
        covers Streamlocal’s software code and grants no rights to any video,
        audio, subtitle or other content shared in a room. If you believe
        content in a room infringes your rights, you can leave the room and, for
        a hosted deployment, contact its operator.
      </p>

      <h2>Rooms and hosting</h2>
      <p>
        Rooms are temporary and expire automatically, and the host can end a
        room earlier with confirmation. Only the current host can upload a
        video, control group playback, discard an incomplete upload or end the
        room; viewers can control their own playback, synchronize with the host,
        chat, use voice and leave. Streamlocal has no moderation tools beyond
        these roles and room closure. If a room is unavailable, expired or full,
        you may not be able to join.
      </p>

      <h2>Service limitations</h2>
      <p>
        Streamlocal is provided as is and without warranties of any kind.
        Availability, playback compatibility, upload completion and
        uninterrupted voice or chat are not guaranteed. Uploads depend on the
        host’s browser, device memory and connection, and playback depends on
        each participant’s browser codecs. Network failures, browser limits and
        provider outages can interrupt features. Rooms close and media is
        deleted; keep your own copies of files you need. Streamlocal is not a
        backup or storage service.
      </p>
      <p>
        The MIT License’s warranty disclaimer and limitation of liability apply
        to the software. Nothing in these terms limits rights that cannot be
        limited by law. Self-hosted deployments are operated by their own
        operators, who may set different limits and policies.
      </p>

      <h2>Privacy</h2>
      <p>
        The <Link to="/privacy">privacy policy</Link> explains what room
        participants and Cloudflare services can see and how data is deleted. Do
        not share personal or sensitive information in rooms.
      </p>
    </article>
  );
}
