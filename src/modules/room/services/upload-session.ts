import { mediaDiagnostic, mediaFailure, mediaStep } from "./media-failure";
import { socketDetail, roomFailureMessage } from "./socket-failure";
import { reportError, withReference } from "@/common/services/error-reporting";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import type { PublicSettings } from "@/shared/config/settings";
import type { ErrorCode } from "@/shared/contracts/http";
import type { UploadStart } from "@/shared/contracts/upload";
import type { RoomConnection } from "./room-connection";
import FfmpegProcessor from "./ffmpeg-processor";
import { UploadScheduler, type TransferStats } from "./upload-scheduler";

class UploadRequestError extends Error {
  constructor(
    readonly code: ErrorCode,
    detail?: string,
  ) {
    super(roomFailureMessage(code, detail, "upload"));
  }
}

interface Options {
  file: File;
  start: UploadStart;
  settings: PublicSettings;
  snapshot: () => RoomSnapshot | null;
  send: RoomConnection["sendUpload"];
  status: (message: string, ratio?: number) => void;
  transferStats?: (stats: TransferStats) => void;
  failed: (message: string) => void;
}

/**
 * Lives only in the original room tab. A reconnect cannot transfer local
 * blobs to a successor. The old attempt drains before a new one begins.
 */
export class UploadSession {
  private processor: FfmpegProcessor | null = null;
  private scheduler: UploadScheduler | null = null;
  private active: AbortController | null = null;
  private closed = false;
  private online = true;
  private retryPending = false;
  private videoId: string | null = null;
  constructor(private readonly options: Options) {}

  dispose() {
    this.closed = true;
    this.active?.abort();
    this.processor?.terminate();
    this.scheduler = null;
  }

  connection(connected: boolean) {
    if (this.closed || connected === this.online) return;
    this.online = connected;
    if (!connected) {
      this.active?.abort();
      return;
    }
    if (this.active) this.retryPending = true;
    else this.resume();
  }

  resume() {
    if (!this.online || this.active || this.closed) return;
    const controller = (this.active = new AbortController());
    void this.run(controller.signal)
      .catch(async (error: unknown) => {
        if (controller.signal.aborted) return;
        const { snapshot, failed, send } = this.options;
        if (error instanceof UploadRequestError)
          console.warn("Video upload failed.", error.code);
        else if (error instanceof Error)
          console.warn("Video upload failed.", error.name || "Error");
        else console.error("Video upload failed with an unexpected value.");
        const current = snapshot();
        if (
          current?.video &&
          current.upload &&
          current.video.id === this.videoId &&
          current.upload.status !== "COMPLETED"
        ) {
          try {
            const [, interruptionError] = await send({
              type: "upload.progress",
              payload: {
                videoId: current.video.id,
                uploadedSegments: current.upload.uploadedSegments,
                availableDurationSeconds:
                  current.video.availableDurationSeconds,
                interrupted: true,
              },
            });
            if (interruptionError)
              console.warn(
                "Upload interruption report failed.",
                interruptionError,
              );
          } catch (cause: unknown) {
            console.warn(
              cause instanceof Error
                ? "Upload interruption report failed."
                : "Unexpected interruption report failure.",
            );
          }
        }
        if (controller.signal.aborted) return;
        const diagnostic = mediaDiagnostic(error);
        failed(
          withReference(
            error instanceof UploadRequestError
              ? error.message
              : mediaFailure(
                  error,
                  this.scheduler
                    ? "Upload interrupted. Retry or discard this video."
                    : "Video preparation failed. Try again.",
                ),
            diagnostic === undefined
              ? undefined
              : reportError("upload", diagnostic),
          ),
        );
      })
      .finally(() => {
        this.active = null;
        if (this.retryPending) {
          this.retryPending = false;
          this.resume();
        }
      });
  }

  private async run(signal: AbortSignal) {
    const { snapshot, start, send, status } = this.options;
    const current = snapshot();
    if (
      !current ||
      current.room.hostParticipantId !== current.selfParticipantId
    )
      return;
    if (
      this.videoId &&
      (current.upload?.participantId !== current.selfParticipantId ||
        current.video?.id !== this.videoId ||
        current.upload.status === "COMPLETED")
    )
      return;

    if (!this.videoId) {
      const result = await send({
        type: "upload.start",
        payload: start,
      });
      const [reply, error] = result;
      if (reply?.type !== "upload.started")
        throw new UploadRequestError(
          error ?? "UNAVAILABLE",
          socketDetail(result),
        );
      this.videoId = reply.payload.video.id;
    }
    signal.throwIfAborted();
    const videoId = this.videoId;

    // A resumed job keeps its prepared segments and acknowledged progress.
    if (!this.scheduler) await this.prepareScheduler(current.room.id, videoId);
    if (!this.scheduler) return;

    signal.throwIfAborted();
    status("");
    await this.scheduler.run(signal);
    signal.throwIfAborted();

    const result = await send({
      type: "upload.complete",
      payload: { videoId },
    });
    const [reply, error] = result;
    if (reply?.type !== "upload.completed")
      throw new UploadRequestError(
        error ?? "UNAVAILABLE",
        socketDetail(result),
      );
    this.dispose();
  }

  /**
   * Retains the segmented output for retries and releases the processor
   * immediately after preparing the scheduler, including on failure.
   */
  private async prepareScheduler(
    roomId: string,
    videoId: string,
  ): Promise<void> {
    const { file, start, settings, send, status } = this.options;
    status("Initializing FFmpeg…");
    const processor = (this.processor = new FfmpegProcessor());
    try {
      await mediaStep(
        () => processor.load(),
        "The video processor could not start. Try again.",
      );
      if (this.closed) return;
      status("Segmenting video…");
      const output = await mediaStep(
        () =>
          processor.segment(
            file,
            {
              video: start.videoTrack,
              audio: start.audioTrack,
              subtitle: start.subtitleTrack,
            },
            (p) => status("Segmenting video…", p),
            settings.segmentDurationSeconds,
          ),
        "The processor could not split the video into segments.",
      );
      if (this.closed) return;

      this.scheduler = new UploadScheduler(output, {
        transferStats: this.options.transferStats,
        origin: location.origin,
        roomId,
        videoId,
        concurrency: settings.uploadConcurrency,
        retries: settings.uploadMaxRetries,
        authorize: async (payload) => {
          const result = await send({
            type: "upload.authorize",
            payload,
          });
          const [reply, error] = result;
          if (reply?.type !== "upload.authorized")
            throw new UploadRequestError(
              error ?? "UNAVAILABLE",
              socketDetail(result),
            );
          return reply.payload;
        },
        progress: async (uploadedSegments, availableDurationSeconds) => {
          const result = await send({
            type: "upload.progress",
            payload: {
              videoId,
              uploadedSegments,
              availableDurationSeconds,
              interrupted: false,
            },
          });
          const [reply, error] = result;
          if (reply?.type !== "upload.progress.accepted")
            throw new UploadRequestError(
              error ?? "UNAVAILABLE",
              socketDetail(result),
            );
        },
      });
    } finally {
      processor.terminate();
      this.processor = null;
    }
  }
}
