import { afterEach, describe, expect, it, vi } from "vitest";
import MicrophoneService from "./microphone";

afterEach(() => vi.unstubAllGlobals());

describe("MicrophoneService", () => {
  it("coalesces automatic and retry requests and releases the captured stream", async () => {
    const track = {
      readyState: "live",
      stop: vi.fn(),
    } as unknown as MediaStreamTrack;
    const stream = {
      getAudioTracks: () => [track],
      getTracks: () => [track],
    } as unknown as MediaStream;
    const getUserMedia = vi.fn(async () => stream);
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
    const microphone = new MicrophoneService();

    const [first, second] = await Promise.all([
      microphone.requestAccess(),
      microphone.requestAccess(),
    ]);

    expect(first).toBe(stream);
    expect(second).toBe(stream);
    expect(getUserMedia).toHaveBeenCalledOnce();
    microphone.release();
    expect(track.stop).toHaveBeenCalledOnce();
  });
});
