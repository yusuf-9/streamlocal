/// <reference types="vite/client" />
import { MediaFailure, mediaStep } from "./media-failure";
import type { FFmpeg as FFmpegClass } from "@ffmpeg/ffmpeg";
import { parseFfmpegSegments } from "@/shared/media/playlist";
import { captionArguments, segmentArguments } from "./media-selection";

import core from "@ffmpeg/core?url";
import wasm from "@ffmpeg/core/wasm?url";

export interface SegmentedOutput {
  playlist: string;
  files: Array<{ name: string; duration: number; body: Blob }>;
}

/**
 * Local FFmpeg loader. The wasm core is fetched only after a file is accepted.
 */
export default class FfmpegProcessor {
  private closed = false;
  private readonly abort = new AbortController();
  terminate() {
    this.closed = true;
    this.abort.abort();
    this.session?.terminate();
    this.session = null;
  }
  private session: FFmpegClass | null = null;

  public async load(initializing?: () => void): Promise<void> {
    if (this.session) return;
    if (!globalThis.WebAssembly || !globalThis.Worker) {
      throw new MediaFailure("This browser lacks WebAssembly or Web Workers.");
    }
    const { FFmpeg } = await import("@ffmpeg/ffmpeg");
    if (this.closed) throw new Error("Cancelled");
    const ffmpeg = (this.session = new FFmpeg());
    const response = await mediaStep(
      () => fetch(wasm, { signal: this.abort.signal }),
      "The browser could not download the video processor.",
      this.abort.signal,
    );
    if (!response.ok || !response.body)
      throw new MediaFailure(
        `The video processor could not load (HTTP ${response.status}).`,
      );
    const bytes = wasm.endsWith(".gz")
      ? response.body.pipeThrough(new DecompressionStream("gzip"))
      : response.body;
    const binary = await new Response(bytes).blob();
    if (this.closed) throw new Error("Cancelled");
    initializing?.();
    const wasmURL = URL.createObjectURL(binary);
    try {
      await ffmpeg.load({
        coreURL: new URL(core, location.href).href,
        wasmURL,
      });
    } finally {
      URL.revokeObjectURL(wasmURL);
    }
  }

  /**
   * Collects the track information and releases the dedicated probe worker.
   * Termination discards its virtual filesystem without awaiting cleanup
   * commands that could replace the original probe failure.
   */
  public async probe(file: File): Promise<string[]> {
    const ffmpeg = this.required();
    const lines: string[] = [];
    const onLog = ({ message }: { message: string }) => lines.push(message);
    ffmpeg.on("log", onLog);
    try {
      await ffmpeg.createDir("/probe");
      await ffmpeg.mount(
        "WORKERFS" as Parameters<FFmpegClass["mount"]>[0],
        { files: [file] },
        "/probe",
      );
      await ffmpeg.exec(["-i", `/probe/${file.name}`]);
    } finally {
      ffmpeg.off("log", onLog);
      this.terminate();
    }
    return lines;
  }

  public async segment(
    file: File,
    selection: { video: number; audio: number | null; subtitle: number | null },
    onProgress: (ratio: number) => void,
    segmentSeconds = 6,
  ): Promise<SegmentedOutput> {
    const ffmpeg = this.required();
    ffmpeg.on("progress", ({ progress }) => {
      if (progress >= 0 && progress <= 1) onProgress(progress);
    });
    try {
      await ffmpeg.createDir("/input");
      await ffmpeg.mount(
        "WORKERFS" as Parameters<FFmpegClass["mount"]>[0],
        { files: [file] },
        "/input",
      );
      const code = await ffmpeg.exec(
        segmentArguments(
          file.name,
          selection.video,
          selection.audio,
          segmentSeconds,
        ),
      );
      if (code !== 0) {
        throw new MediaFailure(
          "This file could not be prepared for playback. Choose another file.",
        );
      }
      const playlist = String(await ffmpeg.readFile("out.m3u8", "utf8"));
      const entries = parseFfmpegSegments(playlist);
      const files: SegmentedOutput["files"] = [];
      for (const { name, durationSeconds } of [
        { name: "init.mp4", durationSeconds: 0 },
        ...entries,
      ]) {
        files.push({
          name,
          duration: durationSeconds,
          body: await blobFrom(ffmpeg, name, "video/mp4"),
        });
      }
      if (selection.subtitle !== null) {
        const captions = await ffmpeg.exec(
          captionArguments(file.name, selection.subtitle),
        );
        if (captions !== 0) {
          throw new MediaFailure(
            "FFmpeg could not convert the selected subtitle track to WebVTT. Try another text track.",
          );
        }
        files.push({
          name: "captions.vtt",
          duration: 0,
          body: await blobFrom(ffmpeg, "captions.vtt", "text/vtt"),
        });
      }
      return { playlist, files };
    } finally {
      this.terminate();
    }
  }

  private required(): FFmpegClass {
    if (!this.session) throw new MediaFailure("FFmpeg is not loaded.");
    return this.session;
  }
}

async function blobFrom(
  ffmpeg: FFmpegClass,
  name: string,
  type: string,
): Promise<Blob> {
  const data = await ffmpeg.readFile(name);
  await ffmpeg.deleteFile(name);
  const bytes =
    typeof data === "string" ? new TextEncoder().encode(data) : data;
  return new Blob([Uint8Array.from(bytes)], { type });
}
