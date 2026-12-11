import { create } from "zustand";
import type { Participant, RoomPlayback, RoomSnapshot } from "@/shared/rest";
import type { ChatMessage } from "@/shared/rest/types";
import type { ParticipantEventType } from "../types";
import type { RoomConnection } from "../messages";

export interface RoomState {
  snapshot: RoomSnapshot | null;
  connection: RoomConnection;
  sessionEnded: boolean;
  videoError: string | null;
  uploadActive: boolean;
  chatMessages: Array<{
    message: ChatMessage;
    pending?: boolean;
    error?: string;
    clientMessageId?: string;
  }>;
  chatCursor: string | null;
  chatHistoryError: string | null;
  setChatPage: (messages: ChatMessage[], nextCursor: string | null) => void;
  setChatHistoryError: (error: string | null) => void;
  addPendingChat: (
    clientMessageId: string,
    text: string,
    participantId: string,
    displayName: string,
  ) => void;
  applyChatMessage: (message: ChatMessage, clientMessageId?: string) => void;
  failChatMessage: (clientMessageId: string, error: string) => void;
  setSnapshot: (snapshot: RoomSnapshot) => void;
  setConnection: (connection: RoomConnection) => void;
  setVideoError: (message: string | null) => void;
  setUploadActive: (active: boolean) => void;
  applyPlayback: (input: {
    videoId: string;
    playback: RoomPlayback;
    uploadedThroughSeconds: number;
  }) => void;
  applyUploadProgress: (input: {
    videoId: string;
    status: "uploading" | "complete";
    uploadedThroughSeconds: number;
    uploadedSegments: number;
    segmentCount: number;
  }) => void;
  applyHostDisconnected: (deadlineAt: number | null) => void;
  applyParticipant: (
    type: ParticipantEventType,
    participant: Participant,
  ) => void;
  endSession: () => void;
  reset: () => void;
}

/** Store factory. The module provider creates exactly one instance per room. */
export default function createRoomStore(clock: () => number) {
  return create<RoomState>((set) => ({
    snapshot: null,
    connection: "connecting",
    sessionEnded: false,
    videoError: null,
    uploadActive: false,
    chatMessages: [],
    chatCursor: null,
    chatHistoryError: null,

    setChatPage: (messages, nextCursor) =>
      set((state) => {
        const known = new Set(
          state.chatMessages.map(({ message }) => message.id),
        );
        const oldestIncoming = oldestChatMessage(messages);
        const hasOlderRows =
          oldestIncoming !== null &&
          state.chatMessages.some(({ message }) =>
            isEarlierChatMessage(message, oldestIncoming),
          );
        return {
          chatMessages: [
            ...messages
              .filter((message) => !known.has(message.id))
              .map((message) => ({ message })),
            ...state.chatMessages,
          ].sort(
            (a, b) =>
              a.message.createdAt - b.message.createdAt ||
              a.message.id.localeCompare(b.message.id),
          ),
          chatCursor: hasOlderRows ? state.chatCursor : nextCursor,
          chatHistoryError: null,
        };
      }),
    setChatHistoryError: (chatHistoryError) => set({ chatHistoryError }),
    addPendingChat: (clientMessageId, text, participantId, displayName) =>
      set((state) => ({
        chatMessages: [
          ...state.chatMessages,
          {
            message: {
              id: clientMessageId,
              participantId,
              displayName,
              text,
              createdAt: clock(),
            },
            pending: true,
            clientMessageId,
          },
        ],
      })),
    applyChatMessage: (message, clientMessageId) =>
      set((state) => {
        const duplicate = state.chatMessages.some(
          ({ message: current }) => current.id === message.id,
        );
        const remaining = state.chatMessages.filter((item) =>
          typeof clientMessageId === "string"
            ? item.clientMessageId !== clientMessageId
            : true,
        );
        if (duplicate && remaining.length === state.chatMessages.length)
          return {};
        return {
          chatMessages: (duplicate
            ? remaining
            : [...remaining, { message }]
          ).sort(
            (a, b) =>
              a.message.createdAt - b.message.createdAt ||
              a.message.id.localeCompare(b.message.id),
          ),
        };
      }),
    failChatMessage: (clientMessageId, error) =>
      set((state) => ({
        chatMessages: state.chatMessages.map((item) =>
          item.clientMessageId === clientMessageId
            ? { ...item, pending: false, error }
            : item,
        ),
      })),

    setSnapshot: (snapshot) => set({ snapshot, sessionEnded: false }),

    setConnection: (connection) => set({ connection }),
    setVideoError: (videoError) => set({ videoError }),
    setUploadActive: (uploadActive) => set({ uploadActive }),

    applyPlayback: ({ videoId, playback, uploadedThroughSeconds }) =>
      set((state) => {
        if (state.snapshot?.video?.id !== videoId) return {};
        return {
          snapshot: {
            ...state.snapshot,
            video: {
              ...state.snapshot.video,
              playback,
              uploadedThroughSeconds,
            },
          },
        };
      }),

    applyUploadProgress: ({
      videoId,
      status,
      uploadedThroughSeconds,
      uploadedSegments,
      segmentCount,
    }) =>
      set((state) => {
        if (state.snapshot?.video?.id !== videoId) return {};
        return {
          snapshot: {
            ...state.snapshot,
            video: {
              ...state.snapshot.video,
              status,
              uploadedThroughSeconds,
              uploadedSegments,
              segmentCount,
            },
          },
        };
      }),

    applyHostDisconnected: (hostDisconnectedDeadline) =>
      set((state) => {
        if (!state.snapshot?.video) return {};
        return {
          snapshot: {
            ...state.snapshot,
            video: { ...state.snapshot.video, hostDisconnectedDeadline },
          },
        };
      }),

    applyParticipant: (type, participant) =>
      set((state) => {
        if (!state.snapshot) return {};

        const exists = state.snapshot.participants.some(
          (person) => person.id === participant.id,
        );
        const participants =
          type === "participant:left"
            ? state.snapshot.participants.filter(
                (person) => person.id !== participant.id,
              )
            : exists
              ? state.snapshot.participants.map((person) =>
                  person.id === participant.id ? participant : person,
                )
              : [...state.snapshot.participants, participant];
        const hostParticipantId =
          participant.role === "host" && type !== "participant:left"
            ? participant.id
            : state.snapshot.hostParticipantId;

        return {
          snapshot: { ...state.snapshot, participants, hostParticipantId },
        };
      }),

    endSession: () =>
      set({ snapshot: null, sessionEnded: true, connection: "ended" }),

    reset: () =>
      set({
        snapshot: null,
        sessionEnded: false,
        connection: "connecting",
        videoError: null,
        uploadActive: false,
        chatMessages: [],
        chatCursor: null,
        chatHistoryError: null,
      }),
  }));
}

function oldestChatMessage(messages: ChatMessage[]): ChatMessage | null {
  return messages.reduce<ChatMessage | null>((oldest, message) => {
    if (!oldest || isEarlierChatMessage(message, oldest)) return message;
    return oldest;
  }, null);
}

function isEarlierChatMessage(
  message: ChatMessage,
  other: ChatMessage,
): boolean {
  return (
    message.createdAt < other.createdAt ||
    (message.createdAt === other.createdAt &&
      message.id.localeCompare(other.id) < 0)
  );
}

export type RoomStore = ReturnType<typeof createRoomStore>;
