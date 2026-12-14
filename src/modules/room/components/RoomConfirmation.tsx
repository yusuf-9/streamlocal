import { useLayoutEffect, useId, useRef } from "react";
import Button from "@/common/components/Button";

interface Props {
  action: "leave" | "terminate";
  pending: boolean;
  cancel: () => void;
  confirm: () => void;
}

/**
 * Uses a native modal dialog to contain focus and support Escape. The cancel
 * action receives initial focus because confirming affects the whole room.
 */
export default function RoomConfirmation({
  action,
  pending,
  cancel,
  confirm,
}: Props) {
  const titleId = useId();
  const descriptionId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    const opener = element?.ownerDocument.activeElement;
    element?.showModal();
    cancelButton.current?.focus();
    return () => {
      element?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className="room-dialog"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
    >
      <h2 id={titleId}>
        {action === "leave" ? "Leave this room?" : "End this room?"}
      </h2>
      <p id={descriptionId}>
        {action === "leave"
          ? "Another connected participant will become the host if one is available."
          : "Everyone will be disconnected, and the invitation will stop working."}
      </p>
      <div className="room-actions">
        <Button ref={cancelButton} onClick={cancel}>
          Cancel
        </Button>
        <Button disabled={pending} onClick={confirm}>
          {action === "leave" ? "Leave room" : "End room for everyone"}
        </Button>
      </div>
    </dialog>
  );
}
