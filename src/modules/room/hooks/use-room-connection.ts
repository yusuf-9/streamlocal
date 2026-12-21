import { socketDetail, roomFailureMessage } from "../services/socket-failure";
import { withReference } from "@/common/services/error-reporting";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { useDependencies } from "@/app/contexts/dependency.context";
import type { PublicSettings } from "@/shared/config/settings";
import type { AdmissionResponse } from "@/shared/contracts/http";
import { ERROR_MESSAGES } from "@/shared/contracts/http";
import { roomPath } from "@/shared/contracts/paths";
import type { PlaybackInput, VoiceRequest } from "@/shared/contracts/realtime";
import { useRoomStoreApi } from "../contexts/store.context";
import type { ChatServiceNotice } from "../services/chat-service";
import {
  RoomConnection,
  type ConnectionState,
} from "../services/room-connection";
import { RoomSession, type RoomSessionNotice } from "../services/room-session";

type Command = "room.leave" | "room.terminate";

interface Controller {
  state: ConnectionState;
  pending: boolean;
  reason: "EXPIRED" | "TERMINATED" | null;
  request: (command: Command) => Promise<void>;
  sendPlayback: (input: PlaybackInput) => void;
  sendUpload: RoomConnection["sendUpload"];
  sendVoice: RoomConnection["sendVoice"];
  sendChat: (body: string, clientMessageId?: string) => void;
  copyInvitation: () => Promise<void>;
}

/**
 * Binds an admitted room session to React presentation. Lifecycle, event
 * projection and identity cleanup live in RoomSession. This hook owns
 * navigation, toasts and component-facing actions. Unmounting drops transport
 * without sending leave and without clearing the stored admission.
 */
export function useRoomConnection(
  admission: Readonly<AdmissionResponse>,
  settings: PublicSettings,
): Controller {
  const navigate = useNavigate();
  const { identity, browser } = useDependencies();
  const store = useRoomStoreApi();
  const active = useRef<RoomSession | null>(null);
  const [state, setState] = useState<ConnectionState>("connecting");
  const [reason, setReason] = useState<Controller["reason"]>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let previous: ConnectionState = "connecting";
    const session = new RoomSession({
      ...browser,
      admission,
      graceMs: settings.reconnectGraceSeconds * 1000,
      requestTimeoutMs: settings.requestTimeoutMs,
      store,
      chatMaxLength: settings.chatMaxLength,
      clearIdentity: identity.clear,
      onState(next) {
        presentConnectionChange(previous, next);
        previous = next;
        setState(next);
        if (next === "left") void navigate("/", { replace: true });
      },
      onTerminal: setReason,
      onNotice: presentRoomNotice,
      onChatNotice: presentChatNotice,
    });
    active.current = session;
    session.start();
    return () => {
      active.current = null;
      session.dispose();
    };
  }, [
    admission,
    browser,
    identity,
    navigate,
    settings.chatMaxLength,
    settings.reconnectGraceSeconds,
    settings.requestTimeoutMs,
    store,
  ]);

  async function request(command: Command): Promise<void> {
    const session = active.current;
    if (!session || pending) return;
    setPending(true);
    const result = await session.request(command);
    const [, error] = result;
    if (active.current !== session) return;
    setPending(false);
    if (error) {
      console.warn("Room command failed.", error);
      toast.error(
        roomFailureMessage(
          error,
          socketDetail(result),
          command === "room.leave" ? "leave" : "terminate",
        ),
      );
    }
  }

  /**
   * Forwards a composer submission or retry to ChatService. Missing session
   * means the admitted room has already been torn down.
   */
  function sendChat(body: string, clientMessageId?: string): void {
    const session = active.current;
    if (!session) {
      toast.error("Chat is unavailable until the room is connected.");
      return;
    }
    session.sendChat(body, clientMessageId);
  }

  async function copyInvitation(): Promise<void> {
    try {
      await browser.copyText(
        new URL(roomPath(admission.roomId), browser.origin).href,
      );
      toast.success("Invitation copied");
    } catch (error: unknown) {
      if (error instanceof DOMException)
        console.warn("Invitation copy failed.", error.name);
      else if (error instanceof Error)
        console.warn("Invitation copy failed.", error.name || "Error");
      else console.error("Invitation copy failed with an unexpected value.");
      toast.error(
        error instanceof DOMException &&
          ["NotAllowedError", "SecurityError"].includes(error.name)
          ? "Clipboard access was denied. Copy the room URL from the address bar."
          : "Could not copy the invitation. Copy the room URL from the address bar.",
      );
    }
  }

  const sendPlayback = useCallback((input: PlaybackInput) => {
    const session = active.current;
    if (!session) return;
    void session.sendPlayback(input).then((result) => {
      const [, error] = result;
      if (!error || active.current !== session) return;
      console.warn("Playback command failed.", error);
      if (input.type !== "playback.position")
        toast.error(
          roomFailureMessage(error, socketDetail(result), "playback"),
        );
    });
  }, []);
  const sendUpload = useCallback<Controller["sendUpload"]>(
    (request) =>
      active.current?.sendUpload(request) ??
      Promise.resolve([null, "UNAVAILABLE"]),
    [],
  );
  const sendVoice = useCallback<Controller["sendVoice"]>(
    (request: VoiceRequest) =>
      active.current?.sendVoice(request) ??
      Promise.resolve([null, "UNAVAILABLE"]),
    [],
  );
  return {
    state,
    pending,
    reason,
    request,
    sendChat,
    sendUpload,
    sendPlayback,
    sendVoice,
    copyInvitation,
  };
}

/**
 * Shows recovery toasts for connection transitions. The first connecting
 * failure and a later established-socket loss use distinct copy.
 */
function presentConnectionChange(
  previous: ConnectionState,
  next: ConnectionState,
): void {
  if (next === "reconnecting" && previous !== "reconnecting") {
    toast.error(
      previous === "connecting"
        ? "Could not connect to the room. Retrying…"
        : "Room connection lost. Trying to reconnect.",
    );
  } else if (next === "connected" && previous === "reconnecting") {
    toast.success("Room connection restored.");
  } else if (next === "unavailable" && previous !== "unavailable") {
    toast.error("Room connection could not be restored.");
  }
}

/**
 * Maps chat notices onto the existing failed-send toast copy. Expected send
 * failures are already logged by ChatService.
 */
function presentChatNotice(notice: ChatServiceNotice): void {
  switch (notice.type) {
    case "unavailable":
      toast.error("Chat is unavailable until the room is connected.");
      return;
    case "invalid":
      toast.error(ERROR_MESSAGES.CHAT_INVALID);
      return;
    case "send-failed":
      toast.error(
        withReference(
          roomFailureMessage(notice.code, notice.detail, "chat"),
          notice.reference,
        ),
      );
  }
}

/**
 * Leave the visible notification in place if autoplay is restricted.
 */
function playAlert(sound: "positive" | "negative") {
  const audio = new Audio("/" + sound + "-alert.mp3");
  void audio.play().catch((error: unknown) => {
    if (
      error instanceof DOMException &&
      (error.name === "NotAllowedError" || error.name === "AbortError")
    )
      return;
    console.warn("Room notification audio unavailable.");
  });
}

/**
 * Maps session notices onto the existing room toast copy. Membership names
 * come from the session so this hook does not read the store for announcements.
 */
function presentRoomNotice(notice: RoomSessionNotice): void {
  switch (notice.type) {
    case "server-error":
      toast.error(roomFailureMessage(notice.code, notice.detail, "command"));
      return;
    case "protocol-error":
      toast.error("The room sent an invalid message. Reconnecting…");
      return;
    case "participant.joined":
      playAlert("positive");
      toast.info(`${notice.displayName} joined the room`);
      return;
    case "participant.left":
      playAlert("negative");
      toast.info(`${notice.displayName} left the room`);
      return;
    case "host.changed":
      toast.info(
        notice.participantId === null
          ? "The room has no host"
          : notice.displayName
            ? `${notice.displayName} is now the host`
            : "The room host changed",
      );
  }
}
