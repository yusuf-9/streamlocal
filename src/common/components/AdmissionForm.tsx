import ReportBug from "./ReportBug";
import { ArrowRight, Hash, UserRound } from "lucide-react";
import { useEffect, useId } from "react";
import Button from "./Button";
import { useAdmission } from "../hooks/use-admission";
import type { AdmissionResponse } from "@/shared/contracts/http";

interface Props {
  siteKey: string | null;
  roomId?: string;
  admitted: (admission: AdmissionResponse) => void;
  onPendingChange?: (pending: boolean) => void;
  unavailable?: () => void;
}

/**
 * Renders the shared create and join form. The security widget has a dedicated
 * container and form feedback remains available to assistive technology.
 */
export default function AdmissionForm(props: Props) {
  const roomId = useId();
  const roomHint = useId();
  const labelId = useId();
  const hintId = useId();
  const errorId = useId();
  const referenceId = useId();
  const { challenge, pending, error, reference, submit } = useAdmission(props);
  const { onPendingChange } = props;
  useEffect(() => {
    onPendingChange?.(pending);
  }, [pending, onPendingChange]);
  return (
    <>
      <form className="admission-form" onSubmit={submit}>
        {!props.roomId && (
          <div className="entry-field">
            <label htmlFor={roomId}>Room name</label>
            <div className="entry-input">
              <Hash size={18} aria-hidden="true" />
              <input
                id={roomId}
                name="name"
                placeholder="Friday movie night"
                required
                maxLength={80}
                readOnly={pending}
                autoComplete="off"
                aria-describedby={roomHint}
              />
            </div>
            <p className="form-hint" id={roomHint}>
              Anyone with the invitation link can see this name.
            </p>
          </div>
        )}
        <div className="entry-field">
          <label htmlFor={labelId}>Display name</label>
          <div className="entry-input">
            <UserRound size={18} aria-hidden="true" />
            <input
              id={labelId}
              name="displayName"
              autoComplete="nickname"
              placeholder="Your name"
              required
              aria-describedby={
                error
                  ? hintId +
                    " " +
                    errorId +
                    (reference ? " " + referenceId : "")
                  : hintId
              }
              readOnly={pending}
            />
          </div>
          <p className="form-hint" id={hintId}>
            Shown to others in the room. No account needed.
          </p>
        </div>
        <Button type="submit" disabled={pending} className="button-primary">
          {props.roomId ? "Join room" : "Create room"}{" "}
          <ArrowRight size={18} aria-hidden="true" />
        </Button>
        <div className="entry-challenge" ref={challenge} />
        {pending && <p role="status">Verifying and opening the room…</p>}
        {error && (
          <p className="form-error" role="alert" id={errorId}>
            {error}
          </p>
        )}
        {reference && (
          <small role="status" id={referenceId}>
            Error code: {reference}
          </small>
        )}
      </form>
      {reference && (
        <ReportBug errorId={reference} label="Report a bug with error code" />
      )}
    </>
  );
}
