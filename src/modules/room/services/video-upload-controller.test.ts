import { afterEach, expect, test, vi } from "vitest";
import * as reporting from "@/common/services/error-reporting";
import { MediaFailure } from "./media-failure";
import type { PublicSettings } from "@/shared/config/settings";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import type { ErrorCode, Result } from "@/shared/contracts/http";
import type { UploadReply, UploadRequest } from "@/shared/contracts/upload";
import {
  VideoUploadController,
  type VideoInspectionProcessor,
  type VideoUploadJob,
  type VideoUploadView,
} from "./video-upload-controller";

const hostId = "183cac1d-78fe-4d42-9871-0ddb2332812c";
const guestId = "2c309fe6-1d2a-4f0d-8a8a-8d8f6a5b4c3d";
const roomId = "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41";
const videoId = "3e4f5a6b-7c8d-4e9f-a0b1-c2d3e4f5a6b7";

const settings: PublicSettings = {
  turnstileSiteKey: null,
  maxParticipants: 20,
  roomTtlSeconds: 86400,
  reconnectGraceSeconds: 120,
  chatMaxLength: 2000,
  requestTimeoutMs: 15000,
  maxUploadBytes: 2_000_000_000,
  initialBufferSeconds: 60,
  segmentDurationSeconds: 6,
  uploadConcurrency: 4,
  uploadMaxRetries: 3,
  playbackReportIntervalSeconds: 5,
  maxVoiceRecoveryAttempts: 3,
  voiceRecoveryIntervalMs: 2000,
  activitySampleIntervalMs: 100,
  activityHoldDurationMs: 300,
  activityRmsThreshold: 0.02,
};

const compatibleLines = [
  "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from '/probe/movie.mp4':",
  "  Duration: 00:00:10.00, start: 0.000000, bitrate: 100 kb/s",
  "  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p, 160x90, 25 fps",
  "  Stream #0:1[0x2](eng): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz",
  "  Stream #0:2[0x3](eng): Audio: ac3 (ac-3 / 0x332D6361), 48000 Hz",
  "  Stream #0:3[0x4](eng): Subtitle: subrip (tx3g / 0x67337874)",
  "  Stream #0:4[0x5](eng): Subtitle: hdmv_pgs_subtitle (pgs)",
];

function snapshot(
  overrides: Partial<RoomSnapshot> & {
    selfParticipantId?: string;
  } = {},
): RoomSnapshot {
  return {
    room: {
      id: roomId,
      name: "Movie night",
      status: "ACTIVE",
      createdAt: 0,
      expiresAt: 86_400_000,
      hostParticipantId: hostId,
    },
    selfParticipantId: hostId,
    participants: [],
    messages: [],
    video: null,
    upload: null,
    playback: { status: "IDLE", positionSeconds: 0, updatedAt: 0 },
    participantPlaybacks: [],
    voiceSessions: [],
    ...overrides,
  };
}

function uploadingSnapshot(): RoomSnapshot {
  return snapshot({
    video: {
      id: videoId,
      filename: "movie.mp4",
      fileSizeBytes: 100,
      durationSeconds: 10,
      width: 160,
      height: 90,
      frameRate: 25,
      videoCodec: "h264",
      audioCodec: "aac",
      hasSubtitles: false,
      availability: "PARTIALLY_AVAILABLE",
      availableDurationSeconds: 4,
      createdAt: 0,
    },
    upload: {
      id: "4f5a6b7c-8d9e-4f0a-b1c2-d3e4f5a6b7c8",
      videoId,
      participantId: hostId,
      status: "UPLOADING",
      uploadedSegments: 1,
      totalSegments: 2,
      createdAt: 0,
      updatedAt: 0,
      completedAt: null,
    },
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((next, fail) => {
    resolve = next;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function processorFake(
  probe: VideoInspectionProcessor["probe"] = async () => compatibleLines,
) {
  return {
    load: vi.fn(async () => undefined),
    probe: vi.fn(probe),
    terminate: vi.fn(),
  };
}

function jobFake() {
  return {
    resume: vi.fn(),
    connection: vi.fn(),
    dispose: vi.fn(),
  };
}

function setup(
  options: {
    snapshot?: RoomSnapshot;
    connected?: boolean;
    send?: (request: UploadRequest) => Promise<Result<UploadReply, ErrorCode>>;
    processors?: VideoInspectionProcessor[];
    jobs?: VideoUploadJob[];
  } = {},
) {
  let current = options.snapshot ?? snapshot();
  const views: VideoUploadView[] = [];
  const processors = options.processors ?? [];
  const jobs = options.jobs ?? [];
  const createdProcessors: VideoInspectionProcessor[] = [];
  const createdJobs: Array<{
    job: VideoUploadJob;
    failed: (message: string) => void;
    status: (message: string) => void;
  }> = [];
  const send =
    options.send ??
    (async () => [null, "UNAVAILABLE"] as Result<UploadReply, ErrorCode>);
  const controller = new VideoUploadController({
    settings: () => settings,
    send: (request) => send(request),
    snapshot: () => current,
    onView: (view) => views.push(view),
    createProcessor: () => {
      const processor = processors.shift() ?? processorFake();
      createdProcessors.push(processor);
      return processor;
    },
    createSession: (session) => {
      const job = jobs.shift() ?? jobFake();
      createdJobs.push({
        job,
        failed: session.failed,
        status: session.status,
      });
      return job;
    },
  });
  controller.update({
    snapshot: current,
    connected: options.connected ?? true,
  });
  return {
    controller,
    views,
    createdProcessors,
    createdJobs,
    send,
    setSnapshot(next: RoomSnapshot) {
      current = next;
      controller.update({
        snapshot: next,
        connected: options.connected ?? true,
      });
    },
    latest() {
      return views.at(-1)!;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("rejects an oversized file before probing", async () => {
  const processor = processorFake();
  const { controller, createdProcessors, latest } = setup({
    processors: [processor],
  });
  const file = new File(["x"], "huge.mp4");
  Object.defineProperty(file, "size", { value: settings.maxUploadBytes + 1 });

  await controller.inspect(file);

  expect(createdProcessors).toHaveLength(0);
  expect(processor.load).not.toHaveBeenCalled();
  expect(latest().source).toBeNull();
  expect(latest().message).toBe(
    `This file is ${settings.maxUploadBytes + 1} bytes. The limit is ${settings.maxUploadBytes} bytes.`,
  );
});

test("replaces an in-flight inspection when another file is chosen", async () => {
  const firstProbe = deferred<string[]>();
  const first = processorFake(() => firstProbe.promise);
  const second = processorFake(async () => compatibleLines);
  const { controller, latest } = setup({ processors: [first, second] });

  const pending = controller.inspect(new File(["a"], "first.mp4"));
  await vi.waitFor(() => expect(first.probe).toHaveBeenCalledOnce());
  await controller.inspect(new File(["b"], "second.mp4"));
  firstProbe.resolve(compatibleLines);
  await pending;

  expect(first.terminate).toHaveBeenCalled();
  expect(latest().source?.fileName).toBe("second.mp4");
  expect(latest().message).toBe("");
});

test("reports invalid sources without keeping a selection", async () => {
  const processor = processorFake(async () => [
    "Input #0, mov,mp4, from '/probe/audio.mp4':",
    "  Stream #0:0: Audio: aac, 48000 Hz, stereo",
  ]);
  const { controller, latest } = setup({ processors: [processor] });

  await controller.inspect(new File(["x"], "audio.mp4"));

  expect(latest().source).toBeNull();
  expect(latest().message).toBe(
    "This file does not have a video track this room can play. Choose another file.",
  );
});

test("keeps accepted default track choices after a successful inspection", async () => {
  const { controller, latest } = setup();

  await controller.inspect(new File(["x"], "movie.mp4"));

  expect(latest().source).toMatchObject({
    fileName: "movie.mp4",
    duration: "00:00:10.00",
    selection: { video: 0, audio: 1, subtitle: null },
  });
  expect(
    latest().source?.streams.find((stream) => stream.index === 4),
  ).toMatchObject({
    selectable: false,
    unavailableReason: "Image subtitles are unavailable.",
  });

  controller.selectTrack("audio", 1);
  controller.selectTrack("subtitle", 3);
  expect(latest().source?.selection).toEqual({
    video: 0,
    audio: 1,
    subtitle: 3,
  });
});

test("starts an upload job from the accepted selection", async () => {
  vi.stubGlobal("MediaSource", {
    isTypeSupported: () => true,
  });
  const job = jobFake();
  const { controller, createdJobs, latest } = setup({ jobs: [job] });
  await controller.inspect(new File(["x"], "movie.mp4"));

  controller.start();

  expect(createdJobs).toHaveLength(1);
  expect(job.resume).toHaveBeenCalledOnce();
  expect(latest().starting).toBe(true);
  expect(latest().source?.fileName).toBe("movie.mp4");
});

test("surfaces interruption and resumes the same job", async () => {
  vi.stubGlobal("MediaSource", {
    isTypeSupported: () => true,
  });
  const job = jobFake();
  const { controller, createdJobs, latest } = setup({ jobs: [job] });
  await controller.inspect(new File(["x"], "movie.mp4"));
  controller.start();

  createdJobs[0].failed("Upload interrupted. Retry or discard this video.");
  expect(latest().retry).toBe(true);
  expect(latest().message).toBe(
    "Upload interrupted. Retry or discard this video.",
  );

  controller.retry();
  expect(latest().retry).toBe(false);
  expect(job.resume).toHaveBeenCalledTimes(2);
});

test("forwards connection changes to the active job", async () => {
  vi.stubGlobal("MediaSource", {
    isTypeSupported: () => true,
  });
  const job = jobFake();
  const { controller } = setup({ jobs: [job] });
  await controller.inspect(new File(["x"], "movie.mp4"));
  controller.start();

  controller.update({ snapshot: snapshot(), connected: false });
  controller.update({ snapshot: snapshot(), connected: true });

  expect(job.connection).toHaveBeenCalledWith(false);
  expect(job.connection).toHaveBeenCalledWith(true);
});

test("discards the active job and reports a failed discard", async () => {
  vi.stubGlobal("MediaSource", {
    isTypeSupported: () => true,
  });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const job = jobFake();
  const send = vi.fn(
    async () => [null, "FORBIDDEN"] as Result<UploadReply, ErrorCode>,
  );
  const { controller, latest, setSnapshot } = setup({ jobs: [job], send });
  await controller.inspect(new File(["x"], "movie.mp4"));
  controller.start();
  setSnapshot(uploadingSnapshot());

  await controller.discard();

  expect(job.dispose).toHaveBeenCalled();
  expect(send).toHaveBeenCalledWith({
    type: "upload.discard",
    payload: { videoId },
  });
  expect(latest().retry).toBe(false);
  expect(latest().message).toBe(
    "Could not discard video. You do not have permission to do this.",
  );
  expect(warn).toHaveBeenCalledWith("Video discard failed.", "FORBIDDEN");
});

test("clears inspection and the active job when the host role is lost", async () => {
  vi.stubGlobal("MediaSource", {
    isTypeSupported: () => true,
  });
  const job = jobFake();
  const processor = processorFake();
  const { controller, latest, setSnapshot } = setup({
    processors: [processor],
    jobs: [job],
  });
  await controller.inspect(new File(["x"], "movie.mp4"));
  expect(latest().source).not.toBeNull();

  setSnapshot(snapshot({ selfParticipantId: guestId }));

  expect(latest().source).toBeNull();
  expect(latest().starting).toBe(false);
  expect(latest().message).toBe("");

  setSnapshot(snapshot());
  await controller.inspect(new File(["x"], "movie.mp4"));
  controller.start();
  setSnapshot(
    snapshot({
      ...uploadingSnapshot(),
      room: {
        ...uploadingSnapshot().room,
        hostParticipantId: guestId,
      },
    }),
  );

  expect(job.dispose).toHaveBeenCalled();
  expect(latest().starting).toBe(false);
});

test("disposes the processor and job and ignores a late inspection", async () => {
  const probe = deferred<string[]>();
  const processor = processorFake(() => probe.promise);
  const job = jobFake();
  const { controller, latest } = setup({
    processors: [processor],
    jobs: [job],
  });

  const pending = controller.inspect(new File(["x"], "movie.mp4"));
  await vi.waitFor(() => expect(processor.probe).toHaveBeenCalledOnce());
  controller.dispose();
  probe.resolve(compatibleLines);
  await pending;

  expect(processor.terminate).toHaveBeenCalled();
  expect(latest().source).toBeNull();
});

test("does not auto-report an application media inspection failure", async () => {
  const report = vi.spyOn(reporting, "reportError");
  const processor = processorFake(async () => {
    throw new MediaFailure("The file has no readable video tracks.");
  });
  const { controller, latest } = setup({ processors: [processor] });

  await controller.inspect(new File(["x"], "corrupt.mp4"));

  expect(report).not.toHaveBeenCalled();
  expect(latest().message).toBe("The file has no readable video tracks.");
  expect(latest().canRetryInspection).toBe(true);
});

test("logs a sanitized inspection failure and keeps the retry copy", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const processor = processorFake(async () => {
    throw new DOMException("secret path", "AbortError");
  });
  const { controller, latest } = setup({ processors: [processor] });

  await controller.inspect(new File(["x"], "movie.mp4"));

  expect(warn).toHaveBeenCalledWith("Video inspection failed.", "AbortError");
  expect(latest().message).toBe(
    "Could not inspect this file. Select it again to retry or choose another file.",
  );
  expect(processor.terminate).toHaveBeenCalled();
});

test("keeps the inspected source when start metadata is rejected", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("MediaSource", { isTypeSupported: () => false });
  const { controller, createdJobs, latest } = setup();
  await controller.inspect(new File(["x"], "movie.mp4"));

  controller.start();

  expect(createdJobs).toHaveLength(0);
  expect(latest().source?.fileName).toBe("movie.mp4");
  expect(latest().starting).toBe(false);
  expect(latest().message).toBe(
    "This browser cannot play the selected codecs. Select other tracks or a different file.",
  );
  expect(warn).toHaveBeenCalledWith("Video upload could not start.", "Error");
});

test("reports an unconfirmed discard without a server error code", async () => {
  vi.stubGlobal("MediaSource", { isTypeSupported: () => true });
  const job = jobFake();
  const send = vi.fn(
    async () => [null, null] as unknown as Result<UploadReply, ErrorCode>,
  );
  const { controller, latest, setSnapshot } = setup({ jobs: [job], send });
  await controller.inspect(new File(["x"], "movie.mp4"));
  controller.start();
  setSnapshot(uploadingSnapshot());

  await controller.discard();

  expect(latest().message).toBe("Discard not confirmed. Try again.");
});

test("clears local upload state after the upload completes", async () => {
  vi.stubGlobal("MediaSource", { isTypeSupported: () => true });
  const job = jobFake();
  const { controller, latest, setSnapshot } = setup({ jobs: [job] });
  await controller.inspect(new File(["x"], "movie.mp4"));
  controller.start();
  setSnapshot({
    ...uploadingSnapshot(),
    upload: {
      ...uploadingSnapshot().upload!,
      status: "COMPLETED",
    },
  });

  expect(job.dispose).toHaveBeenCalled();
  expect(latest().starting).toBe(false);
  expect(latest().retry).toBe(false);
});

test("logs an inspection Error without exposing its message", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const processor = processorFake(async () => {
    throw new Error("secret codec path");
  });
  const { controller, latest } = setup({ processors: [processor] });

  await controller.inspect(new File(["x"], "movie.mp4"));

  expect(warn).toHaveBeenCalledWith("Video inspection failed.", "Error");
  expect(latest().message).toBe(
    "Could not inspect this file. Select it again to retry or choose another file.",
  );
});

test("keeps the inspected source when start throws an unexpected value", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("MediaSource", {
    isTypeSupported: () => {
      throw "private codec detail";
    },
  });
  const { controller, createdJobs, latest } = setup();
  await controller.inspect(new File(["x"], "movie.mp4"));

  controller.start();

  expect(createdJobs).toHaveLength(0);
  expect(latest().source?.fileName).toBe("movie.mp4");
  expect(latest().message).toBe("Choose a supported file.");
  expect(error).toHaveBeenCalledWith(
    "Video upload could not start with an unexpected value.",
  );
});

test("reports an unexpected discard failure without exposing it", async () => {
  vi.stubGlobal("MediaSource", { isTypeSupported: () => true });
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const job = jobFake();
  const send = vi.fn<
    (request: UploadRequest) => Promise<Result<UploadReply, ErrorCode>>
  >(async () => {
    throw "private discard detail";
  });
  const { controller, latest, setSnapshot } = setup({ jobs: [job], send });
  await controller.inspect(new File(["x"], "movie.mp4"));
  controller.start();
  setSnapshot(uploadingSnapshot());

  await controller.discard();

  expect(latest().message).toBe("Discard not confirmed. Try again.");
  expect(logged).toHaveBeenCalledWith(
    "Video discard failed with an unexpected value.",
  );
});

test("logs an unexpected inspection value without exposing it", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const processor = processorFake(async () => {
    throw "private detail";
  });
  const { controller, latest } = setup({ processors: [processor] });

  await controller.inspect(new File(["x"], "movie.mp4"));

  expect(error).toHaveBeenCalledWith(
    "Video inspection failed with an unexpected value.",
  );
  expect(latest().message).toBe(
    "Could not inspect this file. Select it again to retry or choose another file.",
  );
});

test("does not show arbitrary browser exception text when checking codecs", async () => {
  vi.stubGlobal("MediaSource", {
    isTypeSupported: () => {
      throw new Error("private codec path");
    },
  });
  const { controller, latest } = setup();
  await controller.inspect(new File(["x"], "movie.mp4"));
  controller.start();
  expect(latest().message).toBe("Choose a supported file.");
});

test.each(["accepted", "failed"])(
  "rejoining without an active video releases the old job and ignores a late %s discard reply",
  async (result) => {
    vi.stubGlobal("MediaSource", { isTypeSupported: () => true });
    const pending = deferred<Result<UploadReply, ErrorCode>>();
    const job = jobFake();
    const { controller, latest, setSnapshot } = setup({
      jobs: [job],
      send: () => pending.promise,
    });
    await controller.inspect(new File(["a"], "first.mp4"));
    controller.start();
    setSnapshot(uploadingSnapshot());
    const discard = controller.discard();
    setSnapshot(snapshot());
    expect(job.dispose).toHaveBeenCalled();
    expect(latest().cancelling).toBeUndefined();
    await controller.inspect(new File(["b"], "second.mp4"));
    expect(latest().source?.fileName).toBe("second.mp4");
    const replacement = latest();
    pending.resolve(
      result === "accepted"
        ? [
            {
              type: "upload.discard.accepted",
              requestId: "old-discard",
              payload: {
                videoId,
                playback: { status: "IDLE", positionSeconds: 0, updatedAt: 12 },
              },
            },
            null,
          ]
        : [null, "UNAVAILABLE"],
    );
    await discard;
    expect(latest()).toEqual(replacement);
  },
);
