import type RoomsApi from "@/common/api/rooms";
import type { Participant } from "@/shared/rest";
import type MicrophoneService from "./microphone";

const ICE_GATHER_TIMEOUT_MS = 10_000;

/** Browser-side WebRTC endpoints for Cloudflare Realtime. */
export default class AudioConferenceService {
  private publisher: RTCPeerConnection | null = null;
  private receiver: RTCPeerConnection | null = null;
  private receiverSessionId: string | null = null;
  private readonly publishersByMid = new Map<string, string>();
  private subscribedSessionIds = new Set<string>();
  private readonly remoteAudio = new Map<string, HTMLAudioElement>();
  private volumes = new Map<string, number>();
  private playbackBlocked = false;
  private speakingContext: AudioContext | null = null;
  private speakingFrame = 0;
  private failureHandler: (() => void) | null = null;
  private playbackBlockedHandler: ((blocked: boolean) => void) | null = null;
  private subscriptionQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly roomId: string,
    private readonly api: RoomsApi,
    private readonly microphone: MicrophoneService,
  ) {}

  public async publishMicrophone(): Promise<void> {
    if (this.publisher?.connectionState === "connected") return;
    this.publisher?.close();
    const stream = await this.microphone.requestAccess();
    const connection = await this.createConnection();
    this.publisher = connection;
    this.monitorConnection(connection);
    const transceiver = connection.addTransceiver(stream.getAudioTracks()[0], {
      direction: "sendonly",
    });
    await connection.setLocalDescription(await connection.createOffer());
    await this.waitForIce(connection);
    if (!transceiver.mid || !connection.localDescription)
      throw new Error("Microphone negotiation could not start.");
    const result = await this.api.publishAudio(
      this.roomId,
      transceiver.mid,
      connection.localDescription,
    );
    await connection.setRemoteDescription(
      result.sessionDescription as RTCSessionDescriptionInit,
    );
    await this.waitForConnected(connection);
  }

  public async subscribe(
    participants: Participant[],
    restart = false,
  ): Promise<void> {
    const operation = this.subscriptionQueue.then(() =>
      this.subscribeNow(participants, restart),
    );
    this.subscriptionQueue = operation.catch(() => undefined);
    return operation;
  }

  private async subscribeNow(
    participants: Participant[],
    restart: boolean,
  ): Promise<void> {
    const desired = new Set(
      participants.flatMap((person) =>
        person.audioSessionId ? [person.audioSessionId] : [],
      ),
    );
    restart ||= [...this.subscribedSessionIds].some(
      (sessionId) => !desired.has(sessionId),
    );
    let connection = this.receiver;
    try {
      const result = await this.api.subscribeAudio(this.roomId, restart);
      if (!result.sessionId) {
        this.receiver?.close();
        this.receiver = null;
        this.receiverSessionId = null;
        this.subscribedSessionIds.clear();
        this.publishersByMid.clear();
        this.clearRemoteAudio();
        return;
      }
      if (!result.sessionDescription) return;
      connection = this.receiver;
      if (
        restart ||
        !connection ||
        result.sessionId !== this.receiverSessionId
      ) {
        connection?.close();
        this.clearRemoteAudio();
        this.publishersByMid.clear();
        connection = await this.createConnection();
        this.receiver = connection;
        this.receiverSessionId = result.sessionId;
        this.subscribedSessionIds = new Set();
        this.monitorConnection(connection);
        connection.ontrack = (event) => this.attachRemoteTrack(event);
      }
      if (!connection)
        throw new Error("Voice subscription could not be started.");
      for (const track of result.tracks) {
        const participant = participants.find(
          (person) => person.audioSessionId === track.sessionId,
        );
        if (participant) this.publishersByMid.set(track.mid, participant.id);
        this.subscribedSessionIds.add(track.sessionId);
      }
      await connection.setRemoteDescription(
        result.sessionDescription as RTCSessionDescriptionInit,
      );
      const answer = await connection.createAnswer();
      await connection.setLocalDescription(answer);
      await this.waitForIce(connection);
      if (!connection.localDescription)
        throw new Error("Voice subscription could not be completed.");
      await this.api.answerAudio(
        this.roomId,
        result.sessionId,
        connection.localDescription,
      );
      await this.waitForConnected(connection);
    } catch (error) {
      connection?.close();
      if (this.receiver === connection) {
        this.receiver = null;
        this.receiverSessionId = null;
        this.subscribedSessionIds.clear();
        this.publishersByMid.clear();
      }
      throw error;
    }
  }

  private attachRemoteTrack(event: RTCTrackEvent): void {
    const participantId = this.publishersByMid.get(event.transceiver.mid ?? "");
    if (!participantId) return;
    const audio = new Audio();
    audio.autoplay = true;
    audio.srcObject = new MediaStream([event.track]);
    audio.volume = this.volumes.get(participantId) ?? 1;
    this.remoteAudio.set(participantId, audio);
    void audio
      .play()
      .then(() => {
        this.playbackBlocked = false;
        this.playbackBlockedHandler?.(false);
      })
      .catch(() => {
        this.playbackBlocked = true;
        this.playbackBlockedHandler?.(true);
      });
  }

  private clearRemoteAudio(): void {
    this.remoteAudio.forEach((audio) => {
      audio.pause();
      audio.srcObject = null;
    });
    this.remoteAudio.clear();
  }

  public setMuted(muted: boolean): void {
    this.microphone
      .currentStream()
      ?.getAudioTracks()
      .forEach((track) => {
        track.enabled = !muted;
      });
  }

  public async startSpeakingDetection(
    onChange: (isSpeaking: boolean) => void,
  ): Promise<void> {
    this.stopSpeakingDetection();
    const stream = this.microphone.currentStream();
    if (!stream) return;
    const context = new AudioContext();
    this.speakingContext = context;
    await context.resume();
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let speaking = false;
    let above = 0;
    let below = 0;
    const sample = () => {
      if (this.speakingContext !== context) return;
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
      this.speakingFrame = requestAnimationFrame(sample);
    };
    sample();
  }

  public hasMicrophone(): boolean {
    return (
      this.microphone
        .currentStream()
        ?.getAudioTracks()
        .some((track) => track.readyState === "live") ?? false
    );
  }

  public setOnConnectionFailure(handler: () => void): void {
    this.failureHandler = handler;
  }

  public setVolume(participantId: string, volume: number): void {
    const value = Math.min(1, Math.max(0, volume));
    this.volumes.set(participantId, value);
    const audio = this.remoteAudio.get(participantId);
    if (audio) audio.volume = value;
  }

  public isPlaybackBlocked(): boolean {
    return this.playbackBlocked;
  }

  public setOnPlaybackBlocked(handler: (blocked: boolean) => void): void {
    this.playbackBlockedHandler = handler;
  }

  public async playRemoteAudio(): Promise<void> {
    await Promise.all(
      [...this.remoteAudio.values()].map((audio) => audio.play()),
    );
    this.playbackBlocked = false;
    this.playbackBlockedHandler?.(false);
  }

  public dispose(): void {
    this.stopSpeakingDetection();
    this.publisher?.close();
    this.receiver?.close();
    this.remoteAudio.forEach((audio) => {
      audio.pause();
      audio.srcObject = null;
    });
    this.remoteAudio.clear();
    this.microphone.release();
    this.publisher = null;
    this.receiver = null;
    this.receiverSessionId = null;
    this.subscribedSessionIds.clear();
    this.publishersByMid.clear();
  }

  private stopSpeakingDetection(): void {
    cancelAnimationFrame(this.speakingFrame);
    void this.speakingContext?.close();
    this.speakingContext = null;
  }

  private async createConnection(): Promise<RTCPeerConnection> {
    const { iceServers } = await this.api.getTurnCredentials(this.roomId);
    return new RTCPeerConnection({ iceServers });
  }

  private monitorConnection(connection: RTCPeerConnection): void {
    let timer = 0;
    connection.addEventListener("connectionstatechange", () => {
      window.clearTimeout(timer);
      if (
        connection.connectionState === "failed" ||
        connection.connectionState === "closed"
      ) {
        this.failureHandler?.();
      } else if (connection.connectionState === "disconnected") {
        timer = window.setTimeout(() => this.failureHandler?.(), 5000);
      }
    });
  }

  private async waitForIce(connection: RTCPeerConnection): Promise<void> {
    if (connection.iceGatheringState === "complete") return;
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        cleanup();
        reject(
          new Error(
            "Network setup timed out. Check your connection and try again.",
          ),
        );
      }, ICE_GATHER_TIMEOUT_MS);
      const handler = () => {
        if (connection.iceGatheringState !== "complete") return;
        cleanup();
        resolve();
      };
      const cleanup = () => {
        window.clearTimeout(timeout);
        connection.removeEventListener("icegatheringstatechange", handler);
      };
      connection.addEventListener("icegatheringstatechange", handler);
    });
  }

  private async waitForConnected(connection: RTCPeerConnection): Promise<void> {
    if (connection.connectionState === "connected") return;
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(
        () =>
          finish(
            new Error("Voice connection timed out. Please try reconnecting."),
          ),
        15_000,
      );
      const handler = () => {
        if (connection.connectionState === "connected") finish();
        else if (
          connection.connectionState === "failed" ||
          connection.connectionState === "closed"
        )
          finish(
            new Error(
              "Voice connection failed. You can stay in the room as a listener.",
            ),
          );
      };
      const finish = (error?: Error) => {
        window.clearTimeout(timeout);
        connection.removeEventListener("connectionstatechange", handler);
        if (error) reject(error);
        else resolve();
      };
      connection.addEventListener("connectionstatechange", handler);
      handler();
    });
  }
}
