/**
 * Explains room visibility, provider processing, browser storage and deletion
 * in plain language that still matches the Worker, Durable Object and browser
 * behaviour.
 */
export default function Privacy() {
  return (
    <article className="public-document">
      <p className="eyebrow">Streamlocal / privacy</p>
      <h1>Privacy</h1>
      <p className="public-lead">
        Streamlocal is built for temporary, accountless watch parties. There is
        no advertising or third-party tracking in the product.
      </p>
      <p className="public-updated">Last updated: 25 December 2026</p>

      <h2>Who can see a room</h2>
      <p>
        People in the same room can see your display name, whether you are
        connected, your microphone state, whether you are speaking, your
        playback position, the shared video and subtitles, and the room chat.
        Anyone with the invitation link can see the room name and ask to join
        while the room is open and has space. Share the link only with people
        you trust.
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

      <h2>Public usage totals</h2>
      <p>
        The homepage shows how many rooms were created, videos started and
        people joined. Each new admission counts, including the host. Returning
        to the same session does not count again. We keep anonymous daily totals
        indefinitely without identifying individual visitors.
      </p>
      <h2>Error and bug reports</h2>
      <p>
        If something unexpectedly fails, even before you join, the app may send
        an error reference, the operation and selected technical error fields.
        Permission denials, cancellations and routine retries are not reported.
        When you report a bug, we receive your description and any error
        reference you include. Please leave out passwords, access tokens,
        authentication headers, signed links, secrets, private information and
        personal details.
      </p>
      <p>
        Both reports include browser and platform family, app version, UTC
        receipt time and, when available, room ID and country. Cloudflare
        estimates the country from the connection. We do not request location
        permission or store IP addresses or precise locations in reports. We
        store reports privately in Cloudflare D1 for 30 days, even if the room
        closes sooner. An hourly task deletes expired reports.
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
