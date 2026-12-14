import { describe, expect, it, vi } from "vitest";
import MicrophoneService, { captureGrantsMicrophone } from "./microphone";

describe("join microphone capture", () => {
  it("reports a granted stream as available and a rejection as a listener", async () => {
    await expect(
      captureGrantsMicrophone(async () => ({
        getAudioTracks: () => [{ readyState: "live" }],
      })),
    ).resolves.toBe(true);
    await expect(
      captureGrantsMicrophone(async () => {
        throw new Error("Permission denied");
      }),
    ).resolves.toBe(false);
  });
});

it("requests the default microphone with audio processing disabled and releases it", async () => {
  const stop = vi.fn();
  const track = { readyState: "live", stop };
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] };
  const getUserMedia = vi.fn(async () => stream);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  try {
    const microphone = new MicrophoneService();
    await expect(microphone.requestAccess()).resolves.toBe(stream);
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    microphone.release();
    expect(stop).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
