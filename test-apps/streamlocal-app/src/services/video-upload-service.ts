import {
  SignedUploadUrlsResponseSchema,
  StartVideoResponseSchema,
  type UploadFile,
} from "../../shared/contracts";
import { AppError } from "../domain/app-error";
import { ApiClient } from "./api-client";
import { useRoomStore } from "../store/room-store";

interface FfmpegInstance {
  on(event: "log", callback: (event: { message: string }) => void): void;
  on(event: "progress", callback: (event: { progress: number }) => void): void;
  load(config: { classWorkerURL: string; coreURL: string; wasmURL: string }): Promise<void>;
  createDir(path: string): Promise<void>;
  mount(type: string, options: { files: File[] }, path: string): Promise<void>;
  unmount(path: string): Promise<void>;
  deleteDir(path: string): Promise<void>;
  exec(args: string[]): Promise<number>;
  readFile(path: string, encoding?: string): Promise<Uint8Array | string>;
  deleteFile(path: string): Promise<void>;
}

interface Track { index: number; type: "Video" | "Audio" | "Subtitle"; info: string; supported: boolean }
interface FfmpegGlobals {
  FFmpegWASM?: { FFmpeg: new () => FfmpegInstance };
  FFmpegUtil?: { toBlobURL(url: string, mime: string): Promise<string> };
}

declare global { interface Window extends FfmpegGlobals {} }

const api = new ApiClient();
const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;

/** Browser-side media processing and direct-to-R2 upload use case. */
export class VideoUploadService {
  private ffmpeg: FfmpegInstance | null = null;
  private tracks: Track[] = [];
  private logCapture: ((line: string) => void) | null = null;

  constructor(private readonly onStatus: (status: string) => void) {}

  async probe(file: File): Promise<Track[]> {
    if (file.size > MAX_FILE_BYTES) throw new AppError(`This file is ${this.formatSize(file.size)}; the limit is 2 GiB.`, "FILE_TOO_LARGE");
    await this.loadFfmpeg();
    const lines: string[] = [];
    this.logCapture = (line) => lines.push(line);
    await this.mountInput(file, async () => {
      try { await this.ffmpeg!.exec(["-i", `/input/${file.name}`]); } catch { /* probing exits with no output */ }
    });
    this.logCapture = null;
    this.tracks = lines.flatMap((line) => {
      const match = line.match(/^\s*Stream #0:(\d+)[^:]*: (Video|Audio|Subtitle): (.*)$/);
      if (!match) return [];
      const info = match[3];
      const imageSubtitle = /pgs|dvd_subtitle|dvb_subtitle|xsub|vobsub/i.test(info);
      return [{ index: Number(match[1]), type: match[2] as Track["type"], info, supported: !imageSubtitle }];
    });
    if (!this.tracks.some((track) => track.type === "Video") || !this.tracks.some((track) => track.type === "Audio")) {
      throw new AppError("This file needs at least one supported video track and one audio track.", "UNSUPPORTED_MEDIA");
    }
    return this.tracks;
  }

  async processAndUpload(
    file: File,
    options: { audioTrack: number; subtitleTrack: number | null; segmentSeconds: number },
  ): Promise<void> {
    if (!this.ffmpeg || this.tracks.length === 0) await this.probe(file);
    const outputFiles = new Map<string, Blob>();
    let duration = 0;
    this.onStatus("Segmenting in your browser…");
    await this.mountInput(file, async () => {
      const args = ["-i", `/input/${file.name}`, "-map", "0:v:0", "-map", `0:${options.audioTrack}`, "-c", "copy", "-f", "hls", "-hls_time", String(options.segmentSeconds), "-hls_playlist_type", "vod", "-hls_segment_type", "fmp4", "-hls_fmp4_init_filename", "init.mp4", "-hls_segment_filename", "seg_%03d.m4s", "out.m3u8"];
      const code = await this.ffmpeg!.exec(args);
      if (code !== 0) throw new AppError("The selected video or audio codec could not be segmented.", "SEGMENTATION_FAILED");
      const playlist = await this.readText("out.m3u8");
      const entries: Array<{ name: string; duration: number }> = [];
      let segmentDuration = 0;
      this.lastDurations = { "init.mp4": 0 };
      for (const line of playlist.split("\n")) {
        if (line.startsWith("#EXTINF:")) segmentDuration = Number.parseFloat(line.slice(8));
        else if (line && !line.startsWith("#")) {
          entries.push({ name: line.trim(), duration: segmentDuration });
          this.lastDurations[line.trim()] = segmentDuration;
          duration += segmentDuration;
        }
      }
      if (options.subtitleTrack !== null) this.lastDurations["captions.vtt"] = 0;
      outputFiles.set("init.mp4", await this.readBlob("init.mp4", "video/mp4"));
      for (const entry of entries) outputFiles.set(entry.name, await this.readBlob(entry.name, "video/iso.segment"));
      if (options.subtitleTrack !== null) {
        this.onStatus("Extracting WebVTT subtitles…");
        const subtitleCode = await this.ffmpeg!.exec(["-i", `/input/${file.name}`, "-map", `0:${options.subtitleTrack}`, "-c:s", "webvtt", "-f", "webvtt", "captions.vtt"]);
        if (subtitleCode !== 0) throw new AppError("This subtitle track could not be converted to WebVTT.", "SUBTITLE_CONVERSION_FAILED");
        outputFiles.set("captions.vtt", await this.readBlob("captions.vtt", "text/vtt"));
      }
      for (const name of ["init.mp4", ...entries.map((entry) => entry.name), ...(options.subtitleTrack === null ? [] : ["captions.vtt"])]) {
        await this.ffmpeg!.deleteFile(name).catch(() => undefined);
      }
    });

    const files: UploadFile[] = [...outputFiles].map(([name, blob]) => ({
      name,
      duration: name === "init.mp4" || name === "captions.vtt" ? 0 : this.segmentDurationFromName(name, duration, outputFiles.size),
      size: blob.size,
    }));
    // Preserve actual segment durations from the generated playlist in the upload manifest.
    const playlistText = await this.readTextFromOutput(files, outputFiles);
    const segmentDurations = playlistText;
    const manifest = files.map((entry) => ({
      ...entry,
      duration: segmentDurations[entry.name] ?? entry.duration,
    }));

    const videoId = await this.createVideo(file, duration, options.subtitleTrack !== null, manifest);
    const uploadable = [...outputFiles.entries()];
    const batchSize = 25;
    for (let offset = 0; offset < uploadable.length; offset += batchSize) {
      const batch = uploadable.slice(offset, offset + batchSize);
      const signed = await api.json(`/api/rooms/${this.roomId()}/videos/${videoId}/upload-urls`, SignedUploadUrlsResponseSchema, { names: batch.map(([name]) => name) });
      const urls = new Map(signed.signedUrls.map((item) => [item.name, item]));
      for (const [name, blob] of batch) {
        const target = urls.get(name);
        if (!target) throw new AppError(`No upload URL was returned for ${name}.`, "UPLOAD_URL_MISSING");
        this.onStatus(`Uploading ${name}…`);
        const response = await fetch(target.url, { method: "PUT", headers: { "Content-Type": target.contentType }, body: blob });
        if (!response.ok) throw new AppError(`Upload failed for ${name} (${response.status}).`, "R2_UPLOAD_FAILED", true);
        const progress = await fetch(`/api/rooms/${this.roomId()}/videos/${videoId}/progress`, {
          method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }),
        });
        if (!progress.ok) throw new AppError(`Could not confirm upload of ${name}.`, "UPLOAD_CONFIRMATION_FAILED", true);
      }
    }
    const complete = await fetch(`/api/rooms/${this.roomId()}/videos/${videoId}/complete`, {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}),
    });
    if (!complete.ok) throw new AppError("The video uploaded but could not be finalized. Retry finalization.", "UPLOAD_FINALIZE_FAILED", true);
    this.onStatus("Upload complete. Your room is ready to watch.");
  }

  private async createVideo(file: File, duration: number, hasSubtitles: boolean, files: UploadFile[]): Promise<string> {
    const result = await api.json(`/api/rooms/${this.roomId()}/videos`, StartVideoResponseSchema, {
      title: file.name,
      size: file.size,
      duration,
      hasSubtitles,
      files,
    });
    return result.videoId;
  }

  private async loadFfmpeg(): Promise<void> {
    if (this.ffmpeg) return;
    const globals = window;
    if (!globals.FFmpegWASM || !globals.FFmpegUtil) throw new AppError("Media tools did not load. Refresh and try again.", "FFMPEG_UNAVAILABLE", true);
    this.onStatus("Loading browser media tools…");
    const { FFmpeg } = globals.FFmpegWASM;
    const { toBlobURL } = globals.FFmpegUtil;
    const instance = new FFmpeg();
    instance.on("log", ({ message }) => this.logCapture?.(message));
    instance.on("progress", ({ progress }) => this.onStatus(`Preparing video… ${Math.round(progress * 100)}%`));
    const lib = "https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.10/dist/umd";
    const core = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm";
    await instance.load({
      classWorkerURL: await toBlobURL(`${lib}/814.ffmpeg.js`, "text/javascript"),
      coreURL: await toBlobURL(`${core}/ffmpeg-core.js`, "text/javascript"),
      wasmURL: await toBlobURL(`${core}/ffmpeg-core.wasm`, "application/wasm"),
    });
    this.ffmpeg = instance;
  }

  private async mountInput(file: File, action: () => Promise<void>): Promise<void> {
    await this.ffmpeg!.createDir("/input");
    await this.ffmpeg!.mount("WORKERFS", { files: [file] }, "/input");
    try { await action(); } finally {
      await this.ffmpeg!.unmount("/input").catch(() => undefined);
      await this.ffmpeg!.deleteDir("/input").catch(() => undefined);
    }
  }

  private async readText(path: string): Promise<string> {
    const value = await this.ffmpeg!.readFile(path, "utf8");
    return typeof value === "string" ? value : new TextDecoder().decode(value);
  }

  private async readBlob(path: string, type: string): Promise<Blob> {
    const value = await this.ffmpeg!.readFile(path);
    return new Blob([value as BlobPart], { type });
  }

  private async readTextFromOutput(files: UploadFile[], _outputFiles: Map<string, Blob>): Promise<Record<string, number>> {
    // FFmpeg output is cleaned from MEMFS after each run; durations are retained in the parser below.
    const entries: Record<string, number> = {};
    const current = this.lastDurations;
    for (const file of files) if (current[file.name] !== undefined) entries[file.name] = current[file.name];
    return entries;
  }

  private lastDurations: Record<string, number> = {};

  private segmentDurationFromName(name: string, _totalDuration: number, _count: number): number {
    return this.lastDurations[name] ?? 0;
  }

  private roomId(): string {
    const id = useRoomStore.getState().room?.id;
    if (!id) throw new AppError("Room information is missing.", "ROOM_MISSING");
    return id;
  }

  private formatSize(bytes: number): string {
    return `${(bytes / (1024 ** 3)).toFixed(1)} GiB`;
  }
}
