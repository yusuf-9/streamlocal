import { create } from "zustand";

export interface MediaTrackOption {
  index: number;
  type: "Video" | "Audio" | "Subtitle";
  info: string;
  supported: boolean;
}

interface UploadStore {
  file: File | null;
  tracks: MediaTrackOption[];
  audioTrack: number | null;
  subtitleTrack: number | null;
  status: string;
  busy: boolean;
  error: string | null;
  setFile(file: File | null): void;
  setTracks(tracks: MediaTrackOption[]): void;
  setAudioTrack(track: number): void;
  setSubtitleTrack(track: number | null): void;
  setStatus(status: string): void;
  setBusy(busy: boolean): void;
  setError(error: string | null): void;
  clear(): void;
}

export const useUploadStore = create<UploadStore>((set) => ({
  file: null,
  tracks: [],
  audioTrack: null,
  subtitleTrack: null,
  status: "",
  busy: false,
  error: null,
  setFile: (file) => set({ file, tracks: [], audioTrack: null, subtitleTrack: null, status: "", error: null }),
  setTracks: (tracks) => set({ tracks, audioTrack: tracks.find((track) => track.type === "Audio")?.index ?? null }),
  setAudioTrack: (audioTrack) => set({ audioTrack }),
  setSubtitleTrack: (subtitleTrack) => set({ subtitleTrack }),
  setStatus: (status) => set({ status }),
  setBusy: (busy) => set({ busy }),
  setError: (error) => set({ error }),
  clear: () => set({ file: null, tracks: [], audioTrack: null, subtitleTrack: null, status: "", busy: false, error: null }),
}));
