import { create } from "zustand";
import type { ChatMessage, Participant, Playback, RoomSnapshot, VideoSummary } from "../../shared/contracts";

type ConnectionState = "disconnected" | "connecting" | "connected" | "reconnecting";
type VoiceState = "idle" | "connected" | "listener" | "failed";

interface RoomStore {
  room: RoomSnapshot | null;
  participantId: string | null;
  connection: ConnectionState;
  voiceState: VoiceState;
  messages: ChatMessage[];
  error: string | null;
  busy: boolean;
  setRoom(room: RoomSnapshot | null): void;
  setParticipantId(id: string | null): void;
  setConnection(state: ConnectionState): void;
  setVoiceState(state: VoiceState): void;
  setMessages(messages: ChatMessage[]): void;
  mergeMessages(messages: ChatMessage[]): void;
  addMessage(message: ChatMessage): void;
  setError(error: string | null): void;
  setBusy(busy: boolean): void;
  setPlayback(playback: Playback): void;
  setVideo(video: VideoSummary | null): void;
  setParticipants(participants: Participant[]): void;
  clear(): void;
}

export const useRoomStore = create<RoomStore>((set) => ({
  room: null,
  participantId: null,
  connection: "disconnected",
  voiceState: "idle",
  messages: [],
  error: null,
  busy: false,
  setRoom: (room) => set({ room }),
  setParticipantId: (participantId) => set({ participantId }),
  setConnection: (connection) => set({ connection }),
  setVoiceState: (voiceState) => set({ voiceState }),
  setMessages: (messages) => set({ messages }),
  mergeMessages: (messages) => set((state) => {
    const combined = new Map([...state.messages, ...messages].map((message) => [message.id, message]));
    return { messages: [...combined.values()].sort((a, b) => a.createdAt - b.createdAt) };
  }),
  addMessage: (message) => set((state) => ({
    messages: state.messages.some((item) => item.id === message.id) ? state.messages : [...state.messages, message],
  })),
  setError: (error) => set({ error }),
  setBusy: (busy) => set({ busy }),
  setPlayback: (playback) => set((state) => state.room ? { room: { ...state.room, playback } } : state),
  setVideo: (video) => set((state) => state.room ? { room: { ...state.room, video } } : state),
  setParticipants: (participants) => set((state) => state.room ? { room: { ...state.room, participants } } : state),
  clear: () => set({ room: null, participantId: null, connection: "disconnected", voiceState: "idle", messages: [], error: null, busy: false }),
}));
