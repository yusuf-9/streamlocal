import type { PublicSettings } from "@/shared/config/settings";

export function About({ settings }: { settings: PublicSettings }) {
  return (
    <>
      <h1>About Streamlocal</h1>
      <p>
        Streamlocal is built for private, temporary watch parties and supports
        up to {settings.maxParticipants} participants per room on this
        deployment.
      </p>
      <p>Viewing depends on the browser and the codecs in the selected file.</p>
    </>
  );
}

export function Privacy() {
  return (
    <>
      <h1>Privacy</h1>
      <p>
        Rooms are temporary. A room invitation identifies the room. Access to
        room content requires admission.
      </p>
      <p>
        This browser can remember your theme choice. Session credentials are
        kept in memory.
      </p>
    </>
  );
}

export function Terms() {
  return (
    <>
      <h1>Terms of use</h1>
      <p>
        Share content only when you have the rights or permission to do so.
        Streamlocal is open-source software provided as is under the MIT
        License.
      </p>
    </>
  );
}
