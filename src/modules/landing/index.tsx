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
      <h1>Watch together with Streamlocal</h1>
      <p>
        Streamlocal is an open-source watch party for local video. Only the host
        needs the file.
      </p>
      <AdmissionForm
        siteKey={siteKey}
        admitted={({ roomId }) => navigate(roomPath(roomId))}
      />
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
        <label htmlFor="invite">Room invitation</label>
        <div className="form-input-row">
          <input
            id="invite"
            value={link}
            onChange={(event) => {
              setLink(event.target.value);
              setInvalid(false);
            }}
            placeholder="Paste a room link"
            required
            aria-invalid={invalid}
            aria-describedby={invalid ? "invite-error" : undefined}
          />
          <Button type="submit">
            Open room <ArrowRight size={16} aria-hidden="true" />
          </Button>
        </div>
        {invalid && (
          <p role="alert" id="invite-error">
            Enter a valid Streamlocal room link.
          </p>
        )}
      </form>
    </>
  );
}
