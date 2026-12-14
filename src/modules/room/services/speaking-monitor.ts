interface ActivitySettings {
  activitySampleIntervalMs: number;
  activityHoldDurationMs: number;
  activityRmsThreshold: number;
}

/**
 * Samples RMS locally and holds the speaking indicator briefly through quiet
 * samples. Each stream owns its timer and can be torn down independently.
 */
export class SpeakingMonitor {
  private timer: ReturnType<typeof setInterval> | null = null;
  private context: AudioContext | null = null;
  private stateChange: (() => void) | undefined;

  constructor(private readonly settings: ActivitySettings) {}

  start(
    stream: MediaStream,
    onChange: (speaking: boolean) => void,
    onStateChange?: () => void,
  ): void {
    this.stop();
    if (typeof AudioContext === "undefined") return;
    const context = new AudioContext();
    this.context = context;
    this.stateChange = onStateChange;
    if (onStateChange) context.addEventListener("statechange", onStateChange);
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let lastActive = -Infinity;
    let speaking = false;
    this.timer = setInterval(() => {
      if (context.state !== "running") return;
      analyser.getFloatTimeDomainData(samples);
      const rms = Math.sqrt(
        samples.reduce((sum, value) => sum + value ** 2, 0) / samples.length,
      );
      const now = performance.now();
      if (rms >= this.settings.activityRmsThreshold) lastActive = now;
      const next = now - lastActive <= this.settings.activityHoldDurationMs;
      if (next !== speaking) {
        speaking = next;
        onChange(speaking);
      }
    }, this.settings.activitySampleIntervalMs);
  }

  /**
   * Reports whether analysis needs a user gesture, independent of remote
   * playback permissions.
   */
  isSuspended(): boolean {
    return (
      this.context?.state === "suspended" ||
      this.context?.state === "interrupted"
    );
  }

  async resume(): Promise<void> {
    await this.context?.resume();
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    const context = this.context;
    this.context = null;
    if (this.stateChange)
      context?.removeEventListener("statechange", this.stateChange);
    this.stateChange = undefined;
    if (context?.state !== "closed")
      void context?.close().catch((error: unknown) => {
        // Timers and references are already released. An unexpected browser
        // cleanup rejection is recorded without exposing a media object.
        if (!(
          error instanceof DOMException && error.name === "InvalidStateError"
        ))
          console.error("Voice analysis cleanup failed.");
      });
  }
}
