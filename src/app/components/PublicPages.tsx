import type { PublicSettings } from "@/shared/config/settings";

/**
 * Describes the limits compiled into this deployment.
 */
export function About({ settings }: { settings: PublicSettings }) {
  return (
    <article className="public-document">
      <p className="eyebrow">Streamlocal / about</p>
      <h1>About Streamlocal</h1>
      <p>
        Choose a display name, complete the browser check and send your
        invitation to friends. Anyone with the link can request entry. You can
        chat and talk before choosing a video.
      </p>
      <h2>Watching together</h2>
      <p>
        The host’s browser prepares a local file for streaming and uploads it in
        segments. Keep that tab open and in the foreground. The host controls
        group playback. Viewers can pause or seek independently and use Sync
        with host to catch up.
      </p>
      <h2>Room and file limits</h2>
      <p>
        This deployment supports up to {settings.maxParticipants} participants
        per room and one video of up to{" "}
        {settings.maxUploadBytes.toLocaleString("en-US")} bytes. Rooms expire{" "}
        {settings.roomTtlSeconds.toLocaleString("en-US")} seconds after
        creation. Refreshing means joining again.
      </p>
      <p>
        Video and audio are copied without transcoding. Playback depends on
        browser codec support. Large files can exhaust device memory.
      </p>
      <h2>Open source</h2>
      <p>
        Streamlocal is available under the MIT License. Visit{" "}
        <a href="https://github.com/yusuf-9/streamlocal">
          Streamlocal on GitHub
        </a>{" "}
        to read the code, host your own instance, contribute or report an issue.
      </p>
    </article>
  );
}

/**
 * Explains room data separately from provider processing and local preferences.
 */
export function Privacy() {
  return (
    <article className="public-document">
      <p className="eyebrow">Streamlocal / privacy</p>
      <h1>Privacy</h1>
      <h2>What others can see</h2>
      <p>
        People admitted with the invitation can see display names, connection
        and microphone status, playback progress, shared video and chat history.
        Keep invitations private. Leaving does not erase earlier messages.
      </p>
      <h2>What the service handles</h2>
      <p>
        Cloudflare runs the room, processes browser checks through Turnstile,
        stores uploaded segments and subtitles in R2 and routes voice through
        Realtime. These services receive network information such as IP
        addresses. Streamlocal does not record voice.
      </p>
      <h2>Retention and deletion</h2>
      <p>
        Room records and chat are temporary. Ending the room or reaching its
        expiry closes access and starts cleanup. Storage deletion can take
        longer because of retries and uploads still in flight. Previously issued
        media links may work until they expire or the object is removed.
      </p>
      <p>
        Session credentials stay in memory. Only your theme preference is saved
        in local storage. Select System to clear the override.
      </p>
    </article>
  );
}

/**
 * States the conditions for sharing content and the service's limits.
 */
export function Terms() {
  return (
    <article className="public-document">
      <p className="eyebrow">Streamlocal / terms</p>
      <h1>Terms of use</h1>
      <h2>Acceptable use</h2>
      <p>
        Use rooms lawfully. Do not harass others, share private information
        without permission, bypass access controls or disrupt the service.
      </p>
      <h2>Copyright</h2>
      <p>
        Share only video, subtitles and messages you have permission to
        distribute to everyone in the room. The MIT License covers the software
        and grants no rights to shared media.
      </p>
      <h2>Service limitations</h2>
      <p>
        Streamlocal is provided as is. Availability, playback compatibility and
        uninterrupted uploads are not guaranteed. Rooms expire and hosts can end
        them early. Keep your own copies of files you need.
      </p>
    </article>
  );
}
