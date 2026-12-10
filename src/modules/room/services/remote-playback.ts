/** Plays remote voice tracks and remembers each participant's local volume. */
export default class RemotePlayback {
  private readonly elements = new Map<string, HTMLAudioElement>();
  private readonly volumes = new Map<string, number>();
  private blocked = false;
  private blockedHandler: ((blocked: boolean) => void) | null = null;

  public attach(participantId: string, track: MediaStreamTrack): void {
    const audio = new Audio();
    audio.autoplay = true;
    audio.srcObject = new MediaStream([track]);
    audio.volume = this.volumes.get(participantId) ?? 1;
    this.elements.set(participantId, audio);
    void audio
      .play()
      .then(() => this.setBlocked(false))
      .catch(() => this.setBlocked(true));
  }

  public clear(): void {
    this.elements.forEach((audio) => {
      audio.pause();
      audio.srcObject = null;
    });
    this.elements.clear();
  }

  public setVolume(participantId: string, volume: number): void {
    const value = Math.min(1, Math.max(0, volume));
    this.volumes.set(participantId, value);
    const audio = this.elements.get(participantId);
    if (audio) audio.volume = value;
  }

  public isBlocked(): boolean {
    return this.blocked;
  }

  public setOnBlocked(handler: (blocked: boolean) => void): void {
    this.blockedHandler = handler;
  }

  public async playAll(): Promise<void> {
    await Promise.all([...this.elements.values()].map((audio) => audio.play()));
    this.setBlocked(false);
  }

  private setBlocked(blocked: boolean): void {
    this.blocked = blocked;
    this.blockedHandler?.(blocked);
  }
}
