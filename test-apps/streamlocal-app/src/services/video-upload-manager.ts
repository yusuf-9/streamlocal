import { toUserMessage } from "../domain/app-error";
import { useUploadStore, type MediaTrackOption } from "../store/upload-store";
import { VideoUploadService } from "./video-upload-service";

/** Owns host upload UI state and delegates media work to the FFmpeg/R2 service. */
export class VideoUploadManager {
  private service = new VideoUploadService((status) => useUploadStore.getState().setStatus(status));

  async selectFile(file: File | null): Promise<void> {
    useUploadStore.getState().setFile(file);
    if (!file) return;
    useUploadStore.getState().setBusy(true);
    try {
      const tracks = await this.service.probe(file) as MediaTrackOption[];
      useUploadStore.getState().setTracks(tracks);
      useUploadStore.getState().setStatus("Choose one audio track and optional text subtitles.");
    } catch (error) {
      useUploadStore.getState().setError(toUserMessage(error));
    } finally {
      useUploadStore.getState().setBusy(false);
    }
  }

  setAudioTrack(track: number): void { useUploadStore.getState().setAudioTrack(track); }
  setSubtitleTrack(track: number | null): void { useUploadStore.getState().setSubtitleTrack(track); }

  async start(): Promise<void> {
    const current = useUploadStore.getState();
    if (!current.file || current.audioTrack === null) {
      current.setError("Choose a file and an audio track first.");
      return;
    }
    current.setBusy(true);
    current.setError(null);
    try {
      await this.service.processAndUpload(current.file, {
        audioTrack: current.audioTrack,
        subtitleTrack: current.subtitleTrack,
        segmentSeconds: 4,
      });
      current.setStatus("Upload complete.");
    } catch (error) {
      current.setError(toUserMessage(error));
    } finally {
      current.setBusy(false);
    }
  }
}
