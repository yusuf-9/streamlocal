// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import Hls from "hls.js";
import { attachCaptions, attachVideo } from "./video-engine";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("unsupported browsers retain an empty media element and a local error", () => {
  const media = document.createElement("video");
  vi.spyOn(Hls, "isSupported").mockReturnValue(false);
  const failed = vi.fn();
  expect(attachVideo(media, "/media/", "fixture", failed)).toBeUndefined();
  expect(failed).toHaveBeenCalledWith(
    expect.stringContaining("Media Source Extensions"),
  );
  expect(media.src).toBe("");
});

test("subtitle network errors stay local, cancellation suppresses stale failures", async () => {
  const request = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockRejectedValueOnce("private")
    .mockRejectedValueOnce("aborted");
  vi.stubGlobal("fetch", request);
  const diagnostic = vi.spyOn(console, "error").mockImplementation(() => {});
  const failed = vi.fn();
  const media = document.createElement("video");
  for (let i = 0; i < 3; i++) {
    const dispose = attachCaptions(
      media,
      "/media/",
      "fixture",
      failed,
      vi.fn(),
    );
    if (i === 2) dispose();
    await Promise.resolve();
    if (i !== 2) dispose();
  }
  expect(failed).toHaveBeenCalledTimes(2);
  expect(diagnostic).toHaveBeenCalledExactlyOnceWith(
    "Unexpected subtitle failure.",
  );
  expect(media.children).toHaveLength(0);
});
