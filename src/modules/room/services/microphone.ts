type CapturedAudio = {
  getAudioTracks: () => Array<{ readyState?: string }>;
};

/** Granted live audio is a microphone. A rejection joins as a listener. */
export async function captureGrantsMicrophone(
  requestAccess: () => Promise<CapturedAudio>,
): Promise<boolean> {
  try {
    const stream = await requestAccess();
    return stream
      .getAudioTracks()
      .some((track) => track.readyState !== "ended");
  } catch {
    return false;
  }
}

/** Owns microphone permission and capture for the lifetime of a room view. */
export default class MicrophoneService {
  private stream: MediaStream | null = null;
  private pendingRequest: Promise<MediaStream> | null = null;
  private generation = 0;

  public requestAccess(): Promise<MediaStream> {
    if (
      this.stream?.getAudioTracks().some((track) => track.readyState === "live")
    )
      return Promise.resolve(this.stream);
    if (this.pendingRequest) return this.pendingRequest;
    if (!navigator.mediaDevices?.getUserMedia)
      return Promise.reject(new Error("Microphone capture is unavailable."));

    const generation = this.generation;
    const request = navigator.mediaDevices
      .getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
      .then((stream) => {
        if (generation !== this.generation) {
          stream.getTracks().forEach((track) => track.stop());
          throw new Error("Microphone request was cancelled.");
        }
        if (stream.getAudioTracks().length === 0) {
          stream.getTracks().forEach((track) => track.stop());
          throw new DOMException("No microphone was found.", "NotFoundError");
        }
        this.stream = stream;
        return stream;
      })
      .finally(() => {
        if (this.pendingRequest === request) this.pendingRequest = null;
      });
    this.pendingRequest = request;
    return request;
  }

  public captureAvailable(): Promise<boolean> {
    return captureGrantsMicrophone(() => this.requestAccess());
  }

  public currentStream(): MediaStream | null {
    return this.stream;
  }

  public release(): void {
    this.generation += 1;
    this.pendingRequest = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }
}
