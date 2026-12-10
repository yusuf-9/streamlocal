import type { Participant } from "../../shared/contracts";
import { AppError } from "../domain/app-error";
import { useRoomStore } from "../store/room-store";
import { TurnCredentialsResponseSchema } from "../../shared/contracts";

interface SignalMessage { type: string; [key: string]: unknown }

/** Owns all microphone, WebRTC, and remote-audio event lifecycles for the room. */
export class VoiceConferenceManager {
  private localStream: MediaStream | null = null;
  private publisher: RTCPeerConnection | null = null;
  private iceServers: RTCIceServer[] = [];
  private readonly subscriptions = new Map<string, RTCPeerConnection>();
  private readonly gains = new Map<string, GainNode>();
  private context: AudioContext | null = null;
  private readonly audioElements = new Map<string, HTMLAudioElement>();
  private resolvePublisherSession: ((sessionId: string) => void) | null = null;

  constructor(private readonly send: (message: SignalMessage) => void) {}

  async join(): Promise<{ canSpeak: boolean; error?: string }> {
    const roomId = useRoomStore.getState().room?.id;
    if (!roomId) throw new AppError("Room information is missing.", "ROOM_MISSING");
    try {
      const response = await fetch(`/api/rooms/${roomId}/turn-credentials`, { credentials: "same-origin" });
      const raw: unknown = await response.json();
      if (!response.ok) throw new AppError("Could not connect to voice services.", "TURN_UNAVAILABLE", true);
      const payload = TurnCredentialsResponseSchema.parse(raw);
      this.iceServers = payload.iceServers;
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError("Could not retrieve voice connection details.", "TURN_UNAVAILABLE", true, { cause: error });
    }

    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      const track = this.localStream.getAudioTracks()[0];
      if (!track) throw new AppError("No microphone track was available.", "MICROPHONE_MISSING");
      const publisherSession = new Promise<string>((resolve, reject) => {
        const timeout = window.setTimeout(() => reject(new AppError("Voice setup timed out.", "VOICE_TIMEOUT", true)), 10000);
        this.resolvePublisherSession = (sessionId) => {
          window.clearTimeout(timeout);
          this.resolvePublisherSession = null;
          resolve(sessionId);
        };
      });
      this.send({ type: "join" });
      const publisherSessionId = await publisherSession;
      this.publisher = new RTCPeerConnection({ iceServers: this.iceServers });
      const transceiver = this.publisher.addTransceiver(track, { direction: "sendonly" });
      const offer = await this.publisher.createOffer();
      await this.publisher.setLocalDescription(offer);
      await this.waitForIce(this.publisher);
      this.send({ type: "publish-offer", publisherSessionId, sessionDescription: this.publisher.localDescription, mid: transceiver.mid });
      return { canSpeak: true };
    } catch (error) {
      this.stopMicrophone();
      if (error instanceof AppError) throw error;
      if (error instanceof DOMException && ["NotAllowedError", "NotFoundError", "NotReadableError"].includes(error.name)) {
        return { canSpeak: false, error: error.name === "NotAllowedError" ? "Microphone permission was denied. You joined as a listener." : "No working microphone was found. You joined as a listener." };
      }
      return { canSpeak: false, error: "Voice publishing could not start. You joined as a listener." };
    }
  }

  async handleSignal(message: SignalMessage): Promise<void> {
    if (message.type === "joined" && typeof message.publisherSessionId === "string") {
      this.resolvePublisherSession?.(message.publisherSessionId);
    } else if (message.type === "publish-answer" && this.publisher) {
      await this.publisher.setRemoteDescription(message.sessionDescription as RTCSessionDescriptionInit);
    } else if (message.type === "subscribe-candidate") {
      const participant = message.participant as Participant & { published?: boolean };
      if (participant.id && participant.id !== useRoomStore.getState().participantId && participant.published) {
        this.send({ type: "subscribe", memberId: participant.id });
      }
    } else if (message.type === "subscribe-offer") {
      await this.answerSubscription(message);
    } else if (message.type === "participant-published") {
      const participantId = String(message.participantId ?? "");
      if (participantId && participantId !== useRoomStore.getState().participantId) {
        this.send({ type: "subscribe", memberId: participantId });
      }
    }
  }

  setMuted(muted: boolean): void {
    for (const track of this.localStream?.getAudioTracks() ?? []) track.enabled = !muted;
  }

  setParticipantVolume(participantId: string, volume: number): void {
    const gain = this.gains.get(participantId);
    if (gain) gain.gain.setTargetAtTime(Math.min(1, Math.max(0, volume)), this.context?.currentTime ?? 0, 0.02);
    const audio = this.audioElements.get(participantId);
    if (audio && !gain) audio.volume = Math.min(1, Math.max(0, volume));
  }

  removeParticipant(participantId: string): void {
    this.subscriptions.get(participantId)?.close();
    this.subscriptions.delete(participantId);
    this.gains.get(participantId)?.disconnect();
    this.gains.delete(participantId);
    this.audioElements.get(participantId)?.remove();
    this.audioElements.delete(participantId);
  }

  async close(): Promise<void> {
    this.publisher?.close();
    this.publisher = null;
    this.stopMicrophone();
    for (const connection of this.subscriptions.values()) connection.close();
    this.subscriptions.clear();
    for (const gain of this.gains.values()) gain.disconnect();
    this.gains.clear();
    for (const audio of this.audioElements.values()) audio.remove();
    this.audioElements.clear();
    await this.context?.close().catch(() => undefined);
    this.context = null;
  }

  private async answerSubscription(message: SignalMessage): Promise<void> {
    const memberId = String(message.memberId ?? "");
    if (!memberId) return;
    const connection = new RTCPeerConnection({ iceServers: this.iceServers });
    this.subscriptions.set(memberId, connection);
    connection.ontrack = (event) => this.attachRemoteAudio(memberId, event);
    await connection.setRemoteDescription(message.sessionDescription as RTCSessionDescriptionInit);
    const answer = await connection.createAnswer();
    await connection.setLocalDescription(answer);
    await this.waitForIce(connection);
    this.send({
      type: "subscribe-answer",
      memberId,
      sessionId: message.sessionId,
      sessionDescription: connection.localDescription,
    });
  }

  private attachRemoteAudio(participantId: string, event: RTCTrackEvent): void {
    const audio = document.createElement("audio");
    audio.autoplay = true;
    audio.playsInline = true;
    audio.dataset.participantId = participantId;
    audio.srcObject = event.streams[0] ?? new MediaStream([event.track]);
    this.audioElements.get(participantId)?.remove();
    this.audioElements.set(participantId, audio);
    if (typeof AudioContext !== "undefined") {
      this.context ??= new AudioContext();
      void this.context.resume().catch(() => undefined);
      const source = this.context.createMediaStreamSource(audio.srcObject as MediaStream);
      const gain = this.context.createGain();
      source.connect(gain).connect(this.context.destination);
      this.gains.set(participantId, gain);
    } else {
      document.body.append(audio);
    }
    void audio.play().catch(() => {
      document.addEventListener("pointerdown", () => void audio.play().catch(() => undefined), { once: true });
    });
  }

  private stopMicrophone(): void {
    for (const track of this.localStream?.getTracks() ?? []) track.stop();
    this.localStream = null;
  }

  private waitForIce(connection: RTCPeerConnection): Promise<void> {
    if (connection.iceGatheringState === "complete") return Promise.resolve();
    return new Promise((resolve) => {
      const timeout = window.setTimeout(resolve, 8000);
      connection.addEventListener("icegatheringstatechange", () => {
        if (connection.iceGatheringState === "complete") {
          window.clearTimeout(timeout);
          resolve();
        }
      }, { once: false });
    });
  }
}
