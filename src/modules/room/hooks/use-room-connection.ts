import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { useDependencies } from "@/app/contexts/dependency.context";
import { isChatBodyValid } from "@/shared/chat/body";
import type { PublicSettings } from "@/shared/config/settings";
import type { AdmissionResponse } from "@/shared/contracts/http";
import { ERROR_MESSAGES } from "@/shared/contracts/http";
import { roomPath } from "@/shared/contracts/paths";
import type { PlaybackInput, VoiceRequest } from "@/shared/contracts/realtime";
import { useRoomStoreApi } from "../contexts/store.context";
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
      clearIdentity: identity.clear,
      onState(next) {
        presentConnectionChange(previous, next);
        previous = next;
        setState(next);
        if (next === "left") void navigate("/", { replace: true });
      },
      onTerminal: setReason,
      onNotice: presentRoomNotice,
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
    settings.reconnectGraceSeconds,
    settings.requestTimeoutMs,
    store,
  ]);

  async function request(command: Command): Promise<void> {
    const session = active.current;
    if (!session || pending) return;
    setPending(true);
    const [, error] = await session.request(command);
    if (active.current !== session) return;
    setPending(false);
    if (error) {
      console.warn("Room command failed.", error);
      toast.error(ERROR_MESSAGES[error]);
    }
  }

  /**
   * Queues an immediate submission and tracks its delivery locally. The
   * original client message id is reused for retries so the server can
   * acknowledge the same persisted message instead of creating a duplicate.
   */
  function sendChat(body: string, clientMessageId = browser.randomId()): void {
    const session = active.current;
    const state = store.getState();
    const snapshot = state.snapshot;
    if (!session || !snapshot) {
      toast.error(ERROR_MESSAGES.UNAVAILABLE);
      return;
    }
    if (!isChatBodyValid(body, settings.chatMaxLength)) {
      toast.error(ERROR_MESSAGES.CHAT_INVALID);
      return;
    }
    const self = snapshot.participants.find(
      ({ id }) => id === snapshot.selfParticipantId,
    );
    if (!self) {
      toast.error(ERROR_MESSAGES.UNAVAILABLE);
      return;
    }
    state.queueChat({
      clientMessageId,
      body,
      displayName: self.displayName,
      createdAt: browser.clock(),
    });
    void session.sendChat(clientMessageId, body).then(([message, error]) => {
      if (active.current !== session) return;
      if (error) {
        store.getState().failChat(clientMessageId);
        console.warn("Chat message failed.", error);
        toast.error(ERROR_MESSAGES[error]);
      } else if (message) store.getState().applyChatMessage(message);
    });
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
        "Could not copy the invitation. Copy the room URL from the address bar.",
      );
    }
  }

  const sendPlayback = useCallback((input: PlaybackInput) => {
    const session = active.current;
    if (!session) return;
    void session.sendPlayback(input).then(([, error]) => {
      if (!error || active.current !== session) return;
      console.warn("Playback command failed.", error);
      if (input.type !== "playback.position")
        toast.error(ERROR_MESSAGES[error]);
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
 * Maps session notices onto the existing room toast copy. Membership names
 * come from the session so this hook does not read the store for announcements.
 */
function presentRoomNotice(notice: RoomSessionNotice): void {
  switch (notice.type) {
    case "server-error":
      toast.error(ERROR_MESSAGES[notice.code]);
      return;
    case "protocol-error":
      toast.error("The room sent an invalid message. Reconnecting…");
      return;
    case "participant.joined":
      toast.info(`${notice.displayName} joined the room`);
      return;
    case "participant.left":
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
