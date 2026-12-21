import { useLayoutEffect, useId, useRef } from "react";
import Button from "@/common/components/Button";

interface Props {
  action: "leave" | "terminate" | "discard" | "cancelProcessing";
  pending: boolean;
  cancel: () => void;
  confirm: () => void;
}

const prompts = {
  leave: {
    title: "Leave this room?",
    description:
      "Another connected participant will become the host if one is available.",
    cancel: "Cancel",
    accept: "Leave room",
  },
  terminate: {
    title: "End this room?",
    description:
      "Everyone will be disconnected, and the invitation will stop working.",
    cancel: "Cancel",
    accept: "End room for everyone",
  },
  cancelProcessing: {
    title: "Cancel processing?",
    description:
      "This stops video preparation. You can choose another file afterwards.",
    cancel: "Keep processing",
    accept: "Cancel processing",
  },
  discard: {
    title: "Discard this upload?",
    description:
      "This stops playback for everyone. It may take several minutes before you can upload another video.",
    cancel: "Keep video",
    accept: "Confirm discard",
  },
};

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
      <h2 id={titleId}>{prompts[action].title}</h2>
      <p id={descriptionId}>{prompts[action].description}</p>
      <div className="room-actions">
        <Button ref={cancelButton} onClick={cancel}>
          {prompts[action].cancel}
        </Button>
        <Button
          className="button-danger room-dialog-confirm"
          disabled={pending}
          onClick={confirm}
        >
          {prompts[action].accept}
        </Button>
      </div>
    </dialog>
  );
}
