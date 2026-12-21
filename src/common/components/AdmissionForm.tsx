import { ArrowRight, ArrowUpRight } from "lucide-react";
import { useId } from "react";
import Button from "./Button";
import { useAdmission } from "../hooks/use-admission";
import type { AdmissionResponse } from "@/shared/contracts/http";

interface Props {
  siteKey: string | null;
  roomId?: string;
  admitted: (admission: AdmissionResponse) => void;
  unavailable?: () => void;
}

/**
 * Renders the shared create and join form. The security widget has a dedicated
 * container and form feedback remains available to assistive technology.
 */
export default function AdmissionForm(props: Props) {
  const labelId = useId();
  const hintId = useId();
  const errorId = useId();
  const { challenge, pending, error, reference, submit } = useAdmission(props);
  return (
    <form className="admission-form" onSubmit={submit}>
      {!props.roomId && (
        <>
          <input
            name="name"
            aria-label="Room name"
            placeholder="Room name"
            required
            maxLength={80}
            readOnly={pending}
            autoComplete="off"
          />
          <p className="form-hint">
            Anyone with the invitation link can see the room name.
          </p>
        </>
      )}
      <label className="sr-only" htmlFor={labelId}>
        Display name
      </label>
      <div className="form-input-row">
        <input
          id={labelId}
          name="displayName"
          autoComplete="nickname"
          placeholder="Your name"
          required
          aria-describedby={`${hintId}${error ? ` ${errorId}` : ""}`}
          readOnly={pending}
        />
        <Button type="submit" disabled={pending} className="button-primary">
          {props.roomId ? "Join room" : "Create room"}
          {props.roomId ? (
            <ArrowRight size={16} aria-hidden="true" />
          ) : (
            <ArrowUpRight size={16} aria-hidden="true" />
          )}
        </Button>
      </div>
      <p className="form-hint" id={hintId}>
        Shown to others in this room. No account needed.
      </p>
      <div ref={challenge} />
      {pending && <p role="status">Verifying and opening the room…</p>}
      {error && (
        <p className="form-error" role="alert" id={errorId}>
          {error}
        </p>
      )}
      {reference && <small>Error code: {reference}</small>}
    </form>
  );
}
