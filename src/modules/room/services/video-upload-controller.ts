import { mediaDiagnostic, mediaFailure, mediaStep } from "./media-failure";
import { socketDetail, roomFailureMessage } from "./socket-failure";
import { reportError, withReference } from "@/common/services/error-reporting";
import type { PublicSettings } from "@/shared/config/settings";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import type { UploadStart } from "@/shared/contracts/upload";
import type { RoomConnection } from "./room-connection";
import FfmpegProcessor from "./ffmpeg-processor";
import {
  acceptFileSize,
  classifyStreams,
  mediaSelectionError,
  parseProbeLog,
  uploadMetadata,
  type ClassifiedStream,
  type TrackSelection,
} from "./media-selection";
import { UploadSession } from "./upload-session";
import type { TransferStats } from "./upload-scheduler";

const INSPECT_FAILURE =
  "Could not inspect this file. Select it again to retry or choose another file.";

/**
 * Probe worker used for one file inspection. Termination must be safe to
 * repeat so replacement, failure and disposal can all release the worker.
 */
export interface VideoInspectionProcessor {
  load(initializing?: () => void): Promise<void>;
  probe(file: File): Promise<string[]>;
  terminate(): void;
}

/**
 * Active upload job. Connection updates pause or resume scheduling without
 * transferring local blobs to another tab.
 */
export interface VideoUploadJob {
  resume(): void;
  connection(connected: boolean): void;
  dispose(): void;
}

interface UploadJobOptions {
  file: File;
  start: UploadStart;
  settings: PublicSettings;
  snapshot: () => RoomSnapshot | null;
  send: RoomConnection["sendUpload"];
  status: (message: string, ratio?: number) => void;
  transferStats: (stats: TransferStats) => void;
  failed: (message: string) => void;
}

/**
 * Presentation state for the host upload workflow. Track lists are classified
 * once per inspection so React can render them without reparsing probe logs.
 */
export interface VideoUploadView {
  source: {
    fileName: string;
    fileSizeBytes: number;
    duration: string | undefined;
    streams: ClassifiedStream[];
    selection: TrackSelection;
  } | null;
  inspectionStage?:
    "Downloading FFmpeg" | "Initializing FFmpeg" | "Reading video metadata";
  canRetryInspection?: boolean;
  ratio?: number;
  stats?: TransferStats;
  cancelling?: boolean;
  message: string;
  retry: boolean;
  starting: boolean;
}

interface VideoUploadControllerOptions {
  settings: () => PublicSettings;
  send: RoomConnection["sendUpload"];
  snapshot: () => RoomSnapshot | null;
  onView: (view: VideoUploadView) => void;
  createProcessor?: () => VideoInspectionProcessor;
  createSession?: (options: UploadJobOptions) => VideoUploadJob;
}

interface InspectedSource {
  file: File;
  lines: string[];
  streams: ClassifiedStream[];
  selection: TrackSelection;
}

const INITIAL_VIEW: VideoUploadView = {
  source: null,
  message: "",
  retry: false,
  starting: false,
};

/**
 * Owns file inspection, track selection, the active upload job, start, retry,
 * discard and cancellation for one mounted upload card. React keeps the
 * picker, drop target and discard confirmation. Disposal ignores late probe
 * results and releases the processor and job.
 */
export class VideoUploadController {
  private processor: VideoInspectionProcessor | null = null;
  private job: VideoUploadJob | null = null;
  private source: InspectedSource | null = null;
  private inspection = 0;
  private activeVideoId?: string;
  private retryFile: File | null = null;
  private disposed = false;
  private view: VideoUploadView = { ...INITIAL_VIEW };

  constructor(private readonly options: VideoUploadControllerOptions) {}

  /**
   * Applies host, lifecycle and connection changes from the room projection.
   * Losing the host role or reaching a terminal upload disposes local work.
   */
  update(context: { snapshot: RoomSnapshot | null; connected: boolean }): void {
    if (this.disposed) return;
    const videoId = context.snapshot?.video?.id;
    const replaced =
      this.activeVideoId !== undefined && this.activeVideoId !== videoId;
    this.activeVideoId = videoId;
    if (
      replaced ||
      (!videoId && this.view.cancelling) ||
      !this.isHost(context.snapshot) ||
      this.isEnded(context.snapshot)
    ) {
      this.releaseWorkflow();
      this.resetView();
      return;
    }
    this.job?.connection(context.connected);
  }

  /**
   * Replaces any in-flight inspection. Oversized files are rejected before a
   * processor is created. A later file or disposal drops stale probe results.
   */
  async inspect(file: File): Promise<void> {
    if (this.disposed || this.job || this.view.starting) return;
    if (
      !this.isHost(this.options.snapshot()) ||
      this.isEnded(this.options.snapshot())
    )
      return;

    const generation = ++this.inspection;
    this.retryFile = null;
    this.resetView();
    this.processor?.terminate();
    this.processor = null;
    this.source = null;

    const accepted = acceptFileSize(
      file.size,
      this.options.settings().maxUploadBytes,
    );
    if (!accepted.ok) {
      this.patchView({
        source: null,
        inspectionStage: undefined,
        message: accepted.message,
      });
      return;
    }

    const worker = (this.processor = this.createProcessor());
    this.patchView({ inspectionStage: "Downloading FFmpeg", message: "" });
    try {
      await mediaStep(
        () =>
          worker.load(() => {
            if (this.isCurrentInspection(generation, worker))
              this.patchView({ inspectionStage: "Initializing FFmpeg" });
          }),
        "The video processor could not start. Try again.",
      );
      if (!this.isCurrentInspection(generation, worker)) return;
      this.patchView({ inspectionStage: "Reading video metadata" });
      const lines = await worker.probe(file);
      if (!this.isCurrentInspection(generation, worker)) return;
      const streams = classifyStreams(parseProbeLog(lines));
      const error = mediaSelectionError(streams);
      if (error) {
        this.patchView({ message: error, source: null });
        return;
      }
      const first = (kind: ClassifiedStream["kind"]) =>
        streams.find((stream) => stream.kind === kind && stream.selectable)
          ?.index ?? null;
      this.source = {
        file,
        lines,
        streams,
        selection: {
          video: first("video") ?? 0,
          audio: first("audio"),
          subtitle: null,
        },
      };
      this.patchView({
        source: this.sourceView(),
        message: "",
      });
    } catch (error: unknown) {
      this.logInspectionFailure(error);
      const diagnostic = mediaDiagnostic(error);
      if (this.isCurrentInspection(generation, worker)) {
        this.retryFile = file;
        this.patchView({
          canRetryInspection: true,
          source: null,
          message: withReference(
            mediaFailure(error, INSPECT_FAILURE),
            diagnostic === undefined
              ? undefined
              : reportError("inspection", diagnostic),
          ),
        });
      }
    } finally {
      if (this.isCurrentInspection(generation, worker))
        this.patchView({ inspectionStage: undefined });
      worker.terminate();
      if (this.processor === worker) this.processor = null;
    }
  }

  /**
   * Clears the local selection before an upload has been reserved.
   */
  clearSelection(): void {
    if (
      this.disposed ||
      (this.job && (!this.view.retry || this.options.snapshot()?.video))
    )
      return;
    this.releaseWorkflow();
    this.resetView();
  }

  /**
   * Reuses the file after a failed processor load or metadata probe.
   */
  async retryInspection(): Promise<void> {
    if (this.retryFile) await this.inspect(this.retryFile);
  }

  /**
   * Records a host track choice for the inspected file. Unsupported options
   * stay visible in the view; start still validates the accepted combination.
   */
  selectTrack(kind: keyof TrackSelection, index: number | null): void {
    if (this.disposed || !this.source) return;
    if (kind === "video" && index === null) return;
    this.source = {
      ...this.source,
      selection: { ...this.source.selection, [kind]: index },
    };
    this.patchView({ source: this.sourceView(), message: "" });
  }

  /**
   * Builds upload metadata from the accepted selection and starts one job.
   * Expected metadata failures keep the current source so the host can retry.
   */
  start(): void {
    if (this.disposed || !this.source || this.job) return;
    try {
      const start = uploadMetadata(
        this.source.file,
        this.source.lines,
        this.source.selection,
      );
      const file = this.source.file;
      this.job = this.createSession({
        file,
        start,
        settings: this.options.settings(),
        send: (request) => this.options.send(request),
        snapshot: () => this.options.snapshot(),
        status: (message, ratio) => {
          if (!this.view.cancelling) this.patchView({ message, ratio });
        },
        transferStats: (stats) => this.patchView({ stats }),
        failed: (message) => this.patchView({ message, retry: true }),
      });
      this.source = null;
      // Keep the read-only track summary visible while the job owns the file.
      this.patchView({ starting: true, message: "" });
      this.job.resume();
    } catch (error: unknown) {
      this.logStartFailure(error);
      const diagnostic = mediaDiagnostic(error);
      this.patchView({
        message: withReference(
          mediaFailure(error, "Choose a supported file."),
          diagnostic === undefined
            ? undefined
            : reportError("upload", diagnostic),
        ),
      });
    }
  }

  /**
   * Resumes the interrupted job without creating a new inspection or session.
   */
  retry(): void {
    if (this.disposed || !this.job) return;
    this.patchView({ retry: false, message: "", ratio: undefined });
    this.job.resume();
  }

  /**
   * Stops local upload work and asks the room to discard the current video.
   * Confirmation stays in React; this method runs only after the host accepts.
   */
  async discard(): Promise<void> {
    const video = this.options.snapshot()?.video;
    if (this.disposed || !video) return;
    this.job?.dispose();
    this.patchView({ retry: false, cancelling: true, message: "" });
    try {
      const result = await this.options.send({
        type: "upload.discard",
        payload: { videoId: video.id },
      });
      const [reply, error] = result;
      if (
        this.disposed ||
        reply ||
        this.options.snapshot()?.video?.id !== video.id
      )
        return;
      if (error) {
        console.warn("Video discard failed.", error);
        this.patchView({
          message: withReference(
            `Could not discard video. ${roomFailureMessage(error, socketDetail(result), "upload")}`,
            reportError("discard", {
              code: error,
              message: socketDetail(result),
            }),
          ),
        });
        return;
      }
      this.patchView({ message: "Discard not confirmed. Try again." });
    } catch (error: unknown) {
      if (error instanceof Error)
        console.warn("Video discard failed.", error.name || "Error");
      else console.error("Video discard failed with an unexpected value.");
      if (!this.disposed && this.options.snapshot()?.video?.id === video.id)
        this.patchView({
          message: withReference(
            "Discard not confirmed. Try again.",
            reportError("discard", error),
          ),
        });
    }
  }

  /**
   * Releases the processor and job. Later inspection or upload callbacks do
   * not update the view.
   */
  dispose(): void {
    this.disposed = true;
    this.inspection += 1;
    this.releaseWorkflow();
  }

  private createProcessor(): VideoInspectionProcessor {
    return this.options.createProcessor?.() ?? new FfmpegProcessor();
  }

  private createSession(options: UploadJobOptions): VideoUploadJob {
    return this.options.createSession?.(options) ?? new UploadSession(options);
  }

  private isHost(snapshot: RoomSnapshot | null): boolean {
    return snapshot?.selfParticipantId === snapshot?.room.hostParticipantId;
  }

  private isEnded(snapshot: RoomSnapshot | null): boolean {
    const status = snapshot?.upload?.status;
    return status === "COMPLETED";
  }

  private isCurrentInspection(
    generation: number,
    worker: VideoInspectionProcessor,
  ): boolean {
    return (
      !this.disposed &&
      generation === this.inspection &&
      this.processor === worker
    );
  }

  private releaseWorkflow(): void {
    this.job?.dispose();
    this.job = null;
    this.processor?.terminate();
    this.processor = null;
    this.source = null;
    this.retryFile = null;
    this.inspection += 1;
  }

  private sourceView(): VideoUploadView["source"] {
    if (!this.source) return null;
    return {
      fileName: this.source.file.name,
      fileSizeBytes: this.source.file.size,
      duration: this.source.lines.join("\n").match(/Duration: ([\d:.]+)/)?.[1],
      streams: this.source.streams,
      selection: this.source.selection,
    };
  }

  private resetView() {
    this.view = { ...INITIAL_VIEW };
    this.options.onView(this.view);
  }

  private patchView(patch: Partial<VideoUploadView>): void {
    if (this.disposed) return;
    this.view = { ...this.view, ...patch };
    this.options.onView(this.view);
  }

  private logInspectionFailure(error: unknown): void {
    if (error instanceof DOMException)
      console.warn("Video inspection failed.", error.name);
    else if (error instanceof Error)
      console.warn("Video inspection failed.", error.name || "Error");
    else console.error("Video inspection failed with an unexpected value.");
  }

  private logStartFailure(error: unknown): void {
    if (error instanceof Error)
      console.warn("Video upload could not start.", error.name || "Error");
    else
      console.error("Video upload could not start with an unexpected value.");
  }
}
