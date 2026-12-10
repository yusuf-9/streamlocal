/** Reports when the local microphone crosses the speaking threshold. */
export default class SpeakingMonitor {
  private context: AudioContext | null = null;
  private frame = 0;

  public async start(
    stream: MediaStream,
    onChange: (isSpeaking: boolean) => void,
  ): Promise<void> {
    this.stop();
    const context = new AudioContext();
    this.context = context;
    await context.resume();
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let speaking = false;
    let above = 0;
    let below = 0;
    const sample = () => {
      if (this.context !== context) return;
      analyser.getFloatTimeDomainData(samples);
      const rms = Math.sqrt(
        samples.reduce((sum, value) => sum + value * value, 0) / samples.length,
      );
      if (rms > 0.045) {
        above += 1;
        below = 0;
      } else {
        below += 1;
        above = 0;
      }
      if (!speaking && above >= 6) {
        speaking = true;
        onChange(true);
      }
      if (speaking && below >= 15) {
        speaking = false;
        onChange(false);
      }
      this.frame = requestAnimationFrame(sample);
    };
    sample();
  }

  public stop(): void {
    cancelAnimationFrame(this.frame);
    void this.context?.close();
    this.context = null;
  }
}
