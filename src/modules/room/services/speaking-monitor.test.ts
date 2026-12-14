import { expect, test, vi } from "vitest";
import { SpeakingMonitor } from "./speaking-monitor";

test("samples RMS, holds the speaking indication and releases its audio graph", () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
  let amplitude = 0.05;
  const close = vi.fn(async () => undefined);
  const analyser = {
    fftSize: 512,
    getFloatTimeDomainData: (samples: Float32Array) => samples.fill(amplitude),
  };
  vi.stubGlobal(
    "AudioContext",
    class {
      state = "running";
      close = close;
      createAnalyser = () => analyser;
      createMediaStreamSource = () => ({ connect: vi.fn() });
    },
  );
  const monitor = new SpeakingMonitor({
    activitySampleIntervalMs: 100,
    activityHoldDurationMs: 300,
    activityRmsThreshold: 0.02,
  });
  const report = vi.fn();
  try {
    monitor.start({} as MediaStream, report);
    vi.advanceTimersByTime(100);
    expect(report.mock.calls).toEqual([[true]]);
    amplitude = 0.01;
    vi.advanceTimersByTime(300);
    expect(report.mock.calls).toEqual([[true]]);
    vi.advanceTimersByTime(100);
    expect(report.mock.calls).toEqual([[true], [false]]);
    monitor.stop();
    expect(close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    monitor.stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
