import { Link } from "react-router";
import type { PublicSettings } from "@/shared/config/settings";
import { AUTHOR_URL, LAST_UPDATED, REPOSITORY_URL } from "./public-document";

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
export default function About({ settings }: { settings: PublicSettings }) {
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
