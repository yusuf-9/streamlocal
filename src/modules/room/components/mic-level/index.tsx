import { useEffect, useRef } from "react";

type Props = {
  stream: MediaStream | null;
};

/** Live input level for the join screen. Stays quiet until capture starts. */
export default function MicLevel({ stream }: Props) {
  const bar = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const track = stream?.getAudioTracks()[0];
    if (!stream || !track) return;
    const context = new AudioContext();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    let frame = 0;
    const tick = () => {
      analyser.getByteTimeDomainData(samples);
      let energy = 0;
      for (const value of samples) {
        const centered = (value - 128) / 128;
        energy += centered * centered;
      }
      const level = Math.min(1, Math.sqrt(energy / samples.length) * 4);
      if (bar.current) bar.current.style.transform = `scaleX(${level})`;
      frame = window.requestAnimationFrame(tick);
    };
    void context.resume().then(() => {
      frame = window.requestAnimationFrame(tick);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      source.disconnect();
      void context.close();
    };
  }, [stream]);

  return (
    <div className="mic-meter" aria-label="Microphone level">
      <span ref={bar} />
    </div>
  );
}
