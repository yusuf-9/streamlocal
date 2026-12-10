/** Checks whether microphone capture is available without retaining the stream. */
export default class MicrophoneService {
  public async checkAvailability(): Promise<boolean> {
    if (!navigator.mediaDevices?.getUserMedia) return false;

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    const available = stream.getAudioTracks().length > 0;
    stream.getTracks().forEach((track) => track.stop());
    return available;
  }
}
