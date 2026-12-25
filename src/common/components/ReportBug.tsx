import { Bug } from "lucide-react";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useDependencies } from "@/app/contexts/dependency.context";
import { countCodePoints } from "@/shared/chat/body";
import {
  BUG_DESCRIPTION_LIMIT,
  bugReportSchema,
} from "@/shared/contracts/bug-reports";
import Button from "./Button";

interface Props {
  errorId?: string;
  compact?: boolean;
  label?: string;
}

/**
 * Open the dialog only on user request. A trigger alongside an error can
 * supply its reference explicitly without searching the DOM or storing it.
 * A distinct label keeps two triggers from sharing one accessible name.
 */
export default function ReportBug({ errorId, compact, label }: Props) {
  const [open, setOpen] = useState(false);
  const accessibleName = label ?? "Report a bug";
  return (
    <>
      <button
        type="button"
        className={
          compact
            ? "inline-flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-(--hover)"
            : "inline-flex items-center gap-1.5 hover:underline"
        }
        title={accessibleName}
        aria-label={accessibleName}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Bug size={compact ? 18 : 15} aria-hidden="true" />
        {!compact && "Report a bug"}
      </button>
      {open && <BugDialog errorId={errorId} close={() => setOpen(false)} />}
    </>
  );
}

const failures = {
  invalid: "Check the description and remove any credentials or private links.",
  unconfirmed: "We couldn’t confirm your report was saved. Please try again.",
  unexpected: "An unexpected error interrupted submission. Please try again.",
};

/**
 * Closing discards the in-memory draft. Retrying unchanged content reuses
 * its reference, while editing a failed draft creates a new submission.
 */
function BugDialog({ errorId, close }: Props & { close: () => void }) {
  const { browser, submitBugReport } = useDependencies();
  const title = useId();
  const notice = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const descriptionField = useRef<HTMLTextAreaElement>(null);
  const submitted = useRef<
    | {
        id: string;
        description: string;
        reference: string;
      }
    | undefined
  >(undefined);
  const [savedId, setSavedId] = useState<string>();
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">(
    "idle",
  );
  const [state, setState] = useState<"draft" | "pending" | "saved">("draft");
  const [error, setError] = useState("");
  const pending = state === "pending";

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    descriptionField.current?.focus();
    return () => element?.close();
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const fields = new FormData(event.currentTarget);
    const description = String(fields.get("description") ?? "");
    const reference = String(fields.get("reference") ?? "").trim();
    if (
      reference &&
      !bugReportSchema.shape.errorId.safeParse(reference).success
    ) {
      setError("Enter a valid error code or leave the reference blank.");
      return;
    }
    if (!description.trim()) {
      setError("Describe what went wrong.");
      return;
    }
    if (countCodePoints(description.trim()) > BUG_DESCRIPTION_LIMIT) {
      setError("Keep the description within 2,000 characters.");
      return;
    }
    const unchanged =
      submitted.current?.description === description &&
      submitted.current.reference === reference;
    const submission = unchanged ? submitted.current!.id : browser.randomId();
    submitted.current = { id: submission, description, reference };
    setSavedId(submission);
    setError("");
    setState("pending");
    const result = await submitBugReport({
      id: submission,
      description,
      errorId: reference || undefined,
    }).catch((): "unexpected" => "unexpected");
    if (result === "saved") {
      setState("saved");
      return;
    }
    setState("draft");
    setError(failures[result]);
  }

  async function copyReference(): Promise<void> {
    if (!savedId) return;
    try {
      await browser.copyText(savedId);
      setCopyState("copied");
    } catch (error: unknown) {
      if (error instanceof DOMException)
        console.warn("Bug reference copy failed.", error.name);
      else if (error instanceof Error)
        console.warn("Bug reference copy failed.", error.name || "Error");
      else console.warn("Bug reference copy failed.");
      setCopyState("failed");
    }
  }

  const field =
    "mt-1 block w-full rounded-md border border-(--input-border) bg-(--input) p-2 font-normal";
  return (
    <dialog
      ref={dialog}
      className="room-dialog"
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) close();
      }}
    >
      <h2 id={title}>Report a bug</h2>
      {state === "saved" ? (
        <>
          <p role="status">
            Thanks, your report was saved. Keep this reference for follow-up.
          </p>
          <code className="block select-all rounded-md bg-(--raised) p-3 text-sm wrap-anywhere">
            {savedId}
          </code>
          <Button className="mt-2 w-full" onClick={() => void copyReference()}>
            {copyState === "copied" ? "Reference copied" : "Copy reference"}
          </Button>
          <p className="form-hint" aria-live="polite">
            {copyState === "copied"
              ? "Reference copied to the clipboard."
              : copyState === "failed"
                ? "Copy failed. Select the reference above instead."
                : ""}
          </p>
          <Button className="button-primary mt-4 w-full" onClick={close}>
            Done
          </Button>
        </>
      ) : (
        <form onSubmit={handleSubmit} onChange={() => setError("")}>
          <p id={notice} className="text-sm text-(--muted)">
            Include steps to reproduce the problem. Leave out passwords, access
            tokens, authentication headers, signed links, secrets and personal
            details. We include your browser and platform family, app version,
            room ID and country when available.
          </p>
          <label className="mt-4 block font-semibold">
            What went wrong?
            <textarea
              ref={descriptionField}
              name="description"
              required
              aria-describedby={notice}
              rows={5}
              className={field}
              readOnly={pending}
            />
          </label>
          <label className="mt-3 block font-semibold">
            Error reference (optional)
            <input
              name="reference"
              defaultValue={errorId}
              autoComplete="off"
              className={field}
              readOnly={pending}
            />
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="room-actions">
            <Button disabled={pending} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending} className="button-primary">
              {pending ? "Submitting…" : "Submit report"}
            </Button>
          </div>
        </form>
      )}
    </dialog>
  );
}
