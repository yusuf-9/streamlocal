import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { useDependencies } from "@/app/contexts/dependency.context";
import { isChatBodyValid } from "@/shared/chat/body";
import type { PublicSettings } from "@/shared/config/settings";
import type { AdmissionResponse } from "@/shared/contracts/http";
import { ERROR_MESSAGES } from "@/shared/contracts/http";
import { roomPath } from "@/shared/contracts/paths";
import type {
  PlaybackInput,
  ServerMessage,
  VoiceRequest,
} from "@/shared/contracts/realtime";
import { useRoomStoreApi } from "../contexts/store.context";
import type { RoomState } from "../store/room.store";
import {
  RoomConnection,
  type ConnectionState,
} from "../services/room-connection";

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
 * Wires a connection to the scoped store for the admitted identity. Terminal
 * transitions clear that identity, while unmounting merely drops transport.
 */
export function useRoomConnection(
  admission: Readonly<AdmissionResponse>,
  settings: PublicSettings,
): Controller {
  const navigate = useNavigate();
  const { identity, browser } = useDependencies();
  const store = useRoomStoreApi();
  const active = useRef<RoomConnection | null>(null);
  const [state, setState] = useState<ConnectionState>("connecting");
  const [reason, setReason] = useState<Controller["reason"]>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let previous: ConnectionState = "connecting";
    const connection = new RoomConnection({
      ...browser,
      admission,
      graceMs: settings.reconnectGraceSeconds * 1000,
      requestTimeoutMs: settings.requestTimeoutMs,
      deliver(frame) {
        if (frame.type === "room.closed") setReason(frame.payload.reason);
        else deliverRoomFrame(store.getState(), frame);
      },
      update(next) {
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
        previous = next;
        setState(next);
        if (next === "left" || next === "closed" || next === "unavailable") {
          identity.clear(admission.roomId);
          store.getState().reset();
        }
        if (next === "left") void navigate("/", { replace: true });
      },
      notice(notice) {
        if (notice.type === "server-error") {
          toast.error(ERROR_MESSAGES[notice.code]);
        } else {
          toast.error("The room sent an invalid message. Reconnecting…");
        }
      },
    });
    active.current = connection;
    connection.start();
    return () => {
      active.current = null;
      connection.dispose();
      store.getState().reset();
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
    const connection = active.current;
    if (!connection || pending) return;
    setPending(true);
    const [, error] = await connection.request(command);
    if (active.current !== connection) return;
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
    const connection = active.current;
    const state = store.getState();
    const snapshot = state.snapshot;
    if (!connection || !snapshot) {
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
    void connection.sendChat(clientMessageId, body).then(([message, error]) => {
      if (active.current !== connection) return;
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

  const sendPlayback = useCallback(
    (input: PlaybackInput) => {
      const connection = active.current;
      if (!connection) return;
      if (input.type === "playback.position") {
        const state = store.getState();
        if (state.snapshot)
          state.applyPosition({
            ...input.payload,
            participantId: state.snapshot.selfParticipantId,
            timestamp: browser.clock(),
          });
      }
      void connection.sendPlayback(input).then(([, error]) => {
        if (!error || active.current !== connection) return;
        console.warn("Playback command failed.", error);
        if (input.type !== "playback.position")
          toast.error(ERROR_MESSAGES[error]);
      });
    },
    [store, browser],
  );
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
 * Applies validated state changes and uses the previous projection for the
 * name of a departed participant. Announcements exist only as transient toasts.
 */
function deliverRoomFrame(state: RoomState, frame: ServerMessage): void {
  switch (frame.type) {
    case "voice.track.published":
    case "voice.track.removed":
    case "voice.participant.updated":
      state.applyVoice(frame.payload);
      return;
    case "participant.playback.updated":
      state.applyPosition(frame.payload);
      return;
    case "playback.reset":
    case "playback.changed":
    case "playback.updated":
      if (state.snapshot)
        state.applySnapshot({
          ...state.snapshot,
          playback: frame.payload,
          participantPlaybacks:
            frame.type === "playback.reset"
              ? []
              : state.snapshot.participantPlaybacks,
        });
      return;
    case "video.created":
    case "playback.started":
    case "upload.finished":
    case "upload.interrupted":
    case "upload.updated":
      if (state.snapshot)
        state.applySnapshot({
          ...state.snapshot,
          ...frame.payload,
          playback:
            frame.type === "playback.started"
              ? frame.payload.playback
              : state.snapshot.playback,
        });
      return;
    case "video.discarded":
      if (state.snapshot?.video?.id === frame.payload.videoId)
        state.applySnapshot({ ...state.snapshot, video: null, upload: null });
      return;
    case "room.snapshot":
      state.applySnapshot(frame.payload);
      return;
    case "participant.joined":
      state.applyMembership(frame);
      toast.info(`${frame.payload.displayName} joined the room`);
      return;
    case "participant.left": {
      const name = state.snapshot?.participants.find(
        ({ id }) => id === frame.payload.participantId,
      )?.displayName;
      state.applyMembership(frame);
      if (name) toast.info(`${name} left the room`);
      return;
    }
    case "host.changed": {
      const id = frame.payload.participantId;
      const name = state.snapshot?.participants.find(
        (participant) => participant.id === id,
      )?.displayName;
      state.applyMembership(frame);
      toast.info(
        id === null
          ? "The room has no host"
          : name
            ? `${name} is now the host`
            : "The room host changed",
      );
      return;
    }
    case "participant.connected":
    case "participant.disconnected":
      state.applyMembership(frame);
      return;
    case "chat.message":
    case "chat.sent":
      state.applyChatMessage(frame.payload);
  }
}
