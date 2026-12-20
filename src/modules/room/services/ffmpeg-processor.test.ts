import { afterEach, beforeEach, expect, test, vi } from "vitest";
import FfmpegProcessor from "./ffmpeg-processor";

const wasmWorker = vi.hoisted(() => ({
  load: vi.fn(),
  on: vi.fn(),
  off: vi.fn(),
  createDir: vi.fn(),
  mount: vi.fn(),
  exec: vi.fn(),
  unmount: vi.fn(),
  deleteDir: vi.fn(),
  terminate: vi.fn(),
}));

vi.mock("@ffmpeg/ffmpeg", () => ({
  FFmpeg: class {
    constructor() {
      return wasmWorker;
    }
  },
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("Worker", class {});
  vi.stubGlobal("location", new URL("http://localhost/"));
  vi.stubGlobal("fetch", () => Promise.resolve(new Response("wasm")));
});

afterEach(() => vi.unstubAllGlobals());

test("releases the probe worker without replacing its original failure", async () => {
  wasmWorker.exec.mockRejectedValue("media probe failed");
  wasmWorker.unmount.mockRejectedValue(new Error("mount cleanup failed"));
  const processor = new FfmpegProcessor();
  await processor.load();

  await expect(processor.probe(new File([], "video.mkv"))).rejects.toBe(
    "media probe failed",
  );
  expect(wasmWorker.off).toHaveBeenCalledWith("log", expect.any(Function));
  expect(wasmWorker.terminate).toHaveBeenCalledOnce();
});

test("returns probe output and releases its one-use worker after success", async () => {
  wasmWorker.on.mockImplementation((_, listener) => {
    listener({ message: "video track" });
  });
  wasmWorker.exec.mockResolvedValue(1);
  const processor = new FfmpegProcessor();
  await processor.load();

  await expect(processor.probe(new File([], "video.mkv"))).resolves.toEqual([
    "video track",
  ]);
  expect(wasmWorker.off).toHaveBeenCalledWith("log", expect.any(Function));
  expect(wasmWorker.terminate).toHaveBeenCalledOnce();
});

test.each([new TypeError("private URL"), "private value"])(
  "identifies the failed processor download (%#)",
  async (cause) => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(cause));
    const processor = new FfmpegProcessor();
    try {
      await expect(processor.load()).rejects.toMatchObject({
        message: "The browser could not download the video processor.",
        cause,
      });
    } finally {
      processor.terminate();
    }
  },
);
