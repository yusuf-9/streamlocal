import type { FFmpeg as FFmpegClass } from "@ffmpeg/ffmpeg";
import { parseFfmpegSegments } from "@/shared/media/playlist";
import { captionArguments, segmentArguments } from "./media-selection";

const FFMPEG_LIB =
  "https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.10/dist/umd";
const FFMPEG_CORE = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm";

export interface SegmentedOutput {
  playlist: string;
  files: Array<{ name: string; duration: number; body: Blob }>;
}

/**
 * Starter FFmpeg loader. The wasm core is fetched only after a file is accepted.
 */
export default class FfmpegProcessor {
  private session: FFmpegClass | null = null;

  public async load(): Promise<void> {
    if (this.session) return;
    if (!globalThis.WebAssembly || !globalThis.Worker) {
      throw new Error("This browser lacks WebAssembly or Web Workers.");
    }
    const { FFmpeg } = await import("@ffmpeg/ffmpeg");
    const { toBlobURL } = await import("@ffmpeg/util");
    const ffmpeg = new FFmpeg();
    await ffmpeg.load({
      classWorkerURL: await toBlobURL(
        `${FFMPEG_LIB}/814.ffmpeg.js`,
        "text/javascript",
      ),
      coreURL: await toBlobURL(
        `${FFMPEG_CORE}/ffmpeg-core.js`,
        "text/javascript",
      ),
      wasmURL: await toBlobURL(
        `${FFMPEG_CORE}/ffmpeg-core.wasm`,
        "application/wasm",
      ),
    });
    this.session = ffmpeg;
  }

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
      await ffmpeg.unmount("/probe").catch(() => undefined);
      await ffmpeg.deleteDir("/probe").catch(() => undefined);
    }
    return lines;
  }

  public async segment(
    file: File,
    selection: { video: number; audio: number; subtitle: number | null },
    onProgress: (ratio: number) => void,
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
        segmentArguments(file.name, selection.video, selection.audio),
      );
      if (code !== 0) {
        throw new Error(
          "This file could not be prepared for playback. Choose another file.",
        );
      }
      const playlist = String(await ffmpeg.readFile("out.m3u8", "utf8"));
      const entries = parseFfmpegSegments(playlist);
      const files: SegmentedOutput["files"] = [];
      for (const name of ["init.mp4", ...entries.map((entry) => entry.name)]) {
        files.push({
          name,
          duration:
            entries.find((entry) => entry.name === name)?.durationSeconds ?? 0,
          body: await blobFrom(ffmpeg, name, "video/mp4"),
        });
      }
      if (selection.subtitle !== null) {
        const captions = await ffmpeg.exec(
          captionArguments(file.name, selection.subtitle),
        );
        if (captions !== 0) {
          throw new Error(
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
      await ffmpeg.unmount("/input").catch(() => undefined);
      await ffmpeg.deleteDir("/input").catch(() => undefined);
    }
  }

  private required(): FFmpegClass {
    if (!this.session) throw new Error("FFmpeg is not loaded.");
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
