import { socketDetail } from "./socket-failure";
import { reportError, withReference } from "@/common/services/error-reporting";
import type { PublicSettings } from "@/shared/config/settings";
import type { VoiceSession } from "@/shared/contracts/domain";
import type { ErrorCode, Result } from "@/shared/contracts/http";
import type { VoiceReply, VoiceRequest } from "@/shared/contracts/realtime";
import type { MicStatus, VoiceStatus } from "@/shared/contracts/voice";
import MicrophoneService from "./microphone";
import { SpeakingMonitor } from "./speaking-monitor";

import { VoiceReceivers, type ReceiverState } from "./voice-receivers";
import {
  gatherCandidates,
  needsRecovery,
  logVoiceFailure,
  voiceFailure,
  VoiceSignalingError,
  type VoicePayload,
} from "./voice-transport";

type Capture = "pending" | "available" | "unavailable";

export type CaptureIssue =
  "denied" | "missing" | "in-use" | "unavailable" | "disconnected";

export interface VoiceView {
  status: VoiceStatus;
  capture: Capture;
  captureIssue: CaptureIssue | null;
  captureReference?: string;
  voiceReference?: string;
  voiceMessage?: string;
  subscriptionMessage?: string;
  audioMessage?: string;
  muted: boolean;
  audioBlocked: boolean;
  subscriptionUnavailable: boolean;
  published: boolean;
  receivers: ReadonlyMap<string, ReceiverState>;
  creatingSession: boolean;
  speaking: ReadonlySet<string>;
}

interface VoiceDependencies {
  participantId: string;
  settings: PublicSettings;
  request: (request: VoiceRequest) => Promise<Result<VoiceReply, ErrorCode>>;
  update: (view: VoiceView) => void;
}

const MAX_ASSIGNMENT_BACKOFF_EXPONENT = 3;

function classifyCaptureFailure(error: unknown): CaptureIssue {
  if (error instanceof DOMException) {
    switch (error.name) {
      case "NotAllowedError":
      case "SecurityError":
        return "denied";
      case "NotFoundError":
      case "DevicesNotFoundError":
        return "missing";
      case "NotReadableError":
      case "TrackStartError":
        return "in-use";
    }
  }
  return "unavailable";
}

/**
 * Owns the microphone queue and shared room controls. Each remote publication
 * negotiates on its own receiver independently of the microphone.
 */
export class VoiceConnection {
  private readonly microphone = new MicrophoneService();
  private readonly receivers: VoiceReceivers;
  private credentials: Promise<RTCIceServer[]> | null = null;
  private readonly blockedAudio = new Map<HTMLAudioElement, string>();
  private readonly audio = new Map<string, HTMLAudioElement>();
  private readonly monitors = new Map<string, SpeakingMonitor>();
  private readonly activity = new Set<string>();
  private queue = Promise.resolve();
  private peer: RTCPeerConnection | null = null;
  private recovery: ReturnType<typeof setTimeout> | null = null;
  private assignmentRetry: ReturnType<typeof setTimeout> | null = null;
  private assignmentBackoff = 0;
  private failurePending = false;
  private failureRetry: ReturnType<typeof setTimeout> | null = null;
  private retries = 0;
  private available = false;
  private readonly lifetime = new AbortController();

  private captureStarted = false;
  private published = false;
  private connectionUncertain = false;
  private sessions: VoiceSession[] = [];
  private lastMic: MicStatus | null = null;
  private publicationId: string | null = null;
  private announced = false;
  private view: Pick<
    VoiceView,
    | "status"
    | "capture"
    | "captureIssue"
    | "muted"
    | "voiceReference"
    | "voiceMessage"
    | "captureReference"
  > = {
    status: "CONNECTING",
    capture: "pending",
    captureIssue: null,
    muted: false,
  };

  constructor(private readonly dependencies: VoiceDependencies) {
    this.receivers = new VoiceReceivers({
      settings: dependencies.settings,
      request: (request, expected) => this.request(request, expected),
      iceServers: () => this.iceServers(),
      attach: (id, track) => this.attachTrack(id, track),
      detach: (id) => this.removeAudio(id),
      changed: () => this.emit(),
    });
  }

  private get stopped(): boolean {
    return this.lifetime.signal.aborted;
  }

  /**
   * Reconciles the latest publications once room signaling is available.
   * Losing the room socket alone does not discard active audio.
   */
  synchronize(available: boolean, sessions: VoiceSession[]): void {
    if (this.stopped) return;
    if (available !== this.available) this.resetAssignmentRetry();
    this.available = available;
    this.sessions = sessions;
    this.receivers.synchronize(
      available,
      sessions.filter(
        (s) => s.participantId !== this.dependencies.participantId,
      ),
    );
    this.emit();
    if (!available) return;
    if (!this.captureStarted && this.view.status !== "FAILED") {
      this.captureStarted = true;
      this.capture();
    }
    this.enqueue();
  }

  /** Requests microphone access without discarding the listening session. */
  capture(): void {
    if (this.stopped) return;
    this.patch({ capture: "pending", captureIssue: null });
    void this.microphone.requestAccess().then(
      (stream) => {
        if (this.stopped) return;
        for (const track of stream.getAudioTracks()) {
          track.enabled = !this.view.muted;
          track.addEventListener(
            "ended",
            () => {
              if (this.stopped) return;
              console.warn("Microphone capture ended.");
              this.failurePending = true;
              this.connectionUncertain = true;
              this.removeAudio(this.dependencies.participantId);
              this.patch({
                capture: "unavailable",
                captureIssue: "disconnected",
                captureReference: reportError("microphone"),
              });
              this.enqueue();
            },
            { once: true },
          );
        }
        if (
          this.published &&
          this.view.capture === "pending" &&
          !this.monitors.has(this.dependencies.participantId)
        )
          this.connectionUncertain = true;
        this.patch({ capture: "available", captureIssue: null });
        this.enqueue();
      },
      (error: unknown) => {
        if (this.stopped) return;
        const issue = classifyCaptureFailure(error);
        if (error instanceof DOMException)
          console.warn("Microphone capture failed.", error.name);
        else if (error instanceof Error)
          console.warn("Microphone capture failed.", error.name || "Error");
        else
          console.error("Microphone capture failed with an unexpected value.");
        this.patch({
          capture: "unavailable",
          captureIssue: issue,
          captureReference: reportError("microphone", error),
        });
        this.enqueue();
      },
    );
  }

  /** Keeps the microphone track and its publication while muting it. */
  toggleMute(): void {
    const muted = !this.view.muted;
    for (const track of this.microphone.currentStream()?.getAudioTracks() ?? [])
      track.enabled = !muted;
    this.patch({ muted });
    this.enqueue();
  }

  /** Restarts bounded voice recovery without readmitting to the room. */
  retry(): void {
    this.receivers.retry();
    if (this.view.status !== "FAILED" && !this.connectionUncertain) {
      this.emit();
      this.enqueue();
      return;
    }
    this.retries = 0;
    this.connectionUncertain = true;
    this.patch({
      status: "RECONNECTING",
      voiceReference: undefined,
      voiceMessage: undefined,
    });
    this.enqueue();
  }

  /** Uses a user gesture to resume playback and local speaking analysis. */
  enableAudio(): void {
    for (const audio of this.audio.values()) this.play(audio);
    for (const monitor of this.monitors.values())
      void monitor.resume().catch((error: unknown) => {
        if (error instanceof DOMException)
          console.warn("Voice analysis could not resume.", error.name);
        else console.error("Voice analysis could not resume.");
      });
  }

  /** Ends capture, playback, timers and transport for this room view. */
  dispose(): void {
    // Closing a peer need not fire a state change for pending ICE listeners.
    this.lifetime.abort();
    this.receivers.dispose();
    if (this.failureRetry !== null) clearTimeout(this.failureRetry);
    this.closePeer();
    this.microphone.release();
  }

  private patch(next: Partial<typeof this.view>): void {
    this.view = { ...this.view, ...next };
    this.emit();
  }

  private emit(): void {
    if (this.stopped) return;
    const speaking = new Set(
      [...this.activity].filter((id) =>
        id === this.dependencies.participantId
          ? !this.view.muted && this.view.capture === "available"
          : this.sessions.some(
              (session) =>
                session.participantId === id && session.micStatus === "UNMUTED",
            ),
      ),
    );
    this.dependencies.update({
      ...this.view,
      speaking,
      audioBlocked:
        this.blockedAudio.size > 0 ||
        [...this.monitors.values()].some((monitor) => monitor.isSuspended()),
      subscriptionUnavailable: this.receivers.unavailable,
      subscriptionMessage: this.receivers.failureMessage,
      audioMessage: this.blockedAudio.values().next().value,
      published: this.published,
      receivers: this.receivers.states,
      creatingSession: !!this.peer && !this.publicationId,
    });
  }

  private enqueue(): void {
    this.queue = this.queue.then(async () => {
      if (this.stopped) return;
      // Retire the failed publication in queue order. Keep the report pending
      // until a ready room socket returns the acknowledgement.
      if (this.failurePending) {
        if (this.peer) this.closePeer();
        if (!this.available || this.failureRetry !== null) return;
        try {
          if (this.publicationId) {
            await this.request(
              {
                type: "voice.publisher.session.close",
                payload: { publicationId: this.publicationId },
              },
              "voice.publisher.session.closed",
            );
            this.publicationId = null;
          }
          this.failurePending = false;
        } catch (error: unknown) {
          if (error instanceof VoiceSignalingError)
            console.warn("Voice status update failed.", error.code);
          else console.error("Voice status update failed.");
          if (this.stopped || !this.available) return;
          this.failureRetry = setTimeout(() => {
            this.failureRetry = null;
            this.enqueue();
          }, this.dependencies.settings.voiceRecoveryIntervalMs);
          return;
        }
      }
      if (
        this.recovery !== null ||
        !this.available ||
        this.view.status === "FAILED"
      )
        return;
      try {
        await this.synchronizePeer();
      } catch (error: unknown) {
        if (this.stopped) return;
        logVoiceFailure("Voice negotiation failed.", error);
        this.connectionUncertain = true;
        this.scheduleRecovery(error);
      }
    });
  }

  private async synchronizePeer(): Promise<void> {
    if (this.connectionUncertain) this.closePeer();
    const stream = this.microphone.currentStream();
    if (
      !this.published &&
      stream?.getAudioTracks().some((track) => track.readyState === "live")
    ) {
      const iceServers = await this.iceServers();
      if (this.stopped || !this.available) return;
      await this.publish(iceServers, stream);
    }
    if (this.published) await this.syncAssignments();
    if (this.announced && this.peer?.connectionState === "connected")
      this.retries = 0;
  }

  /**
   * Coalesce concurrent TURN lookups without keeping credentials after setup.
   * Later attempts can obtain fresh credentials after a network change.
   */
  private iceServers(): Promise<RTCIceServer[]> {
    this.credentials ??= this.request(
      { type: "voice.turn.credentials", payload: {} },
      "voice.turn.credentials.issued",
    )
      .then(({ iceServers }) => iceServers)
      .finally(() => {
        this.credentials = null;
      });
    return this.credentials;
  }

  private createPublisher(iceServers: RTCIceServer[]): RTCPeerConnection {
    this.connectionUncertain = false;
    const peer = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 1 });
    this.peer = peer;
    this.emit();
    const onConnectionChange = () => {
      if (this.peer !== peer || this.failurePending) return;
      if (needsRecovery(peer)) {
        this.scheduleRecovery(
          new VoiceSignalingError(
            "UNAVAILABLE",
            "The outgoing voice connection was lost.",
          ),
        );
      } else if (
        peer.connectionState === "connected" &&
        this.view.status !== "CONNECTED"
      ) {
        this.patch({
          status: "CONNECTED",
          voiceReference: undefined,
          voiceMessage: undefined,
        });
        this.enqueue();
      }
    };
    peer.addEventListener("connectionstatechange", onConnectionChange);
    peer.addEventListener("iceconnectionstatechange", onConnectionChange);
    return peer;
  }

  private async publish(
    iceServers: RTCIceServer[],
    stream: MediaStream,
  ): Promise<void> {
    const track = stream
      .getAudioTracks()
      .find(({ readyState }) => readyState === "live");
    if (!track) return;
    const peer = this.createPublisher(iceServers);
    const transceiver = peer.addTransceiver(track, {
      direction: "sendonly",
      streams: [stream],
    });
    const codecs =
      typeof RTCRtpSender.getCapabilities === "function"
        ? (RTCRtpSender.getCapabilities("audio")?.codecs ?? [])
        : [];
    const opus = codecs.filter(
      ({ mimeType }) => mimeType.toLowerCase() === "audio/opus",
    );
    if (opus.length && typeof transceiver.setCodecPreferences === "function")
      transceiver.setCodecPreferences([
        ...opus,
        ...codecs.filter((codec) => !opus.includes(codec)),
      ]);
    await peer.setLocalDescription(await peer.createOffer());
    await gatherCandidates(peer, this.lifetime.signal);
    if (this.stopped || this.failurePending || track.readyState !== "live")
      return;
    if (transceiver.mid === null || !peer.localDescription?.sdp)
      throw new VoiceSignalingError(
        "UNAVAILABLE",
        "The browser did not create a voice offer.",
      );
    const { publicationId } = await this.request(
      { type: "voice.publisher.session.create", payload: {} },
      "voice.publisher.session.created",
    );
    this.publicationId = publicationId;
    if (this.failurePending || track.readyState !== "live") return;
    this.lastMic = null;
    this.announced = false;
    if (this.view.status !== "RECONNECTING")
      this.patch({ status: "CONNECTING" });
    const payload = await this.request(
      {
        type: "voice.publisher.offer",
        payload: {
          publicationId,
          mid: transceiver.mid,
          description: { type: "offer", sdp: peer.localDescription.sdp },
        },
      },
      "voice.publisher.answer",
    );
    await peer.setRemoteDescription(payload.description);
    // Room exit can race the browser applying the answer.
    if (
      this.stopped ||
      this.failurePending ||
      track.readyState !== "live" ||
      this.peer !== peer
    )
      return;
    this.published = true;
    if (peer.connectionState === "connected")
      this.patch({
        status: "CONNECTED",
        voiceReference: undefined,
        voiceMessage: undefined,
      });
    else this.emit();
    this.monitor(this.dependencies.participantId, stream);
  }

  private async syncAssignments(): Promise<void> {
    if (this.assignmentRetry !== null || this.failurePending || this.stopped)
      return;

    // Mute and ordinary status are replayable assignments. A lost reply
    // leaves the server value unknown but has no effect on SDP negotiation.
    let failed = false;
    const retryAssignment = (error: unknown) => {
      failed = true;
      logVoiceFailure("Voice state update failed.", error);
    };
    if (this.published) await this.syncMute().catch(retryAssignment);
    if (!this.failurePending && this.available && !this.stopped)
      await this.announce().catch(retryAssignment);

    if (!failed) this.assignmentBackoff = 0;
    else if (this.available && !this.failurePending && !this.stopped) {
      this.assignmentRetry = setTimeout(
        () => {
          this.assignmentRetry = null;
          this.enqueue();
        },
        this.dependencies.settings.voiceRecoveryIntervalMs *
          2 ** this.assignmentBackoff,
      );
      this.assignmentBackoff = Math.min(
        MAX_ASSIGNMENT_BACKOFF_EXPONENT,
        this.assignmentBackoff + 1,
      );
    }
  }

  private async syncMute(): Promise<void> {
    const micStatus =
      this.published && this.view.capture === "available"
        ? this.view.muted
          ? "MUTED"
          : "UNMUTED"
        : "UNAVAILABLE";
    const publicationId = this.publicationId;
    if (!publicationId) return;
    if (this.lastMic !== micStatus) {
      // Invalidate the earlier acknowledgement before sending. The desired
      // value can change back to it while this request is awaiting a reply.
      this.lastMic = null;
      await this.request(
        { type: "voice.publisher.mute", payload: { publicationId, micStatus } },
        "voice.publisher.mute.updated",
      );
      this.lastMic = micStatus;
    }
  }

  /** Announce only the negotiated, still-live publisher on this transport. */
  private async announce(): Promise<void> {
    const publicationId = this.publicationId;
    if (
      !publicationId ||
      this.announced ||
      this.connectionUncertain ||
      this.peer?.connectionState !== "connected"
    )
      return;
    await this.request(
      { type: "voice.publisher.connected", payload: { publicationId } },
      "voice.publisher.connected.ack",
    );
    this.announced = true;
  }

  private async request<T extends VoiceReply["type"]>(
    request: VoiceRequest,
    expected: T,
  ): Promise<VoicePayload[T]> {
    if (!this.available || this.stopped)
      throw new VoiceSignalingError(
        "UNAVAILABLE",
        "The room is not connected for voice signaling.",
      );
    const result = await this.dependencies.request(request);
    const [reply, error] = result;
    if (!reply) throw new VoiceSignalingError(error, socketDetail(result));
    if (this.stopped || reply.type !== expected)
      throw new VoiceSignalingError(
        "UNAVAILABLE",
        "The room returned an unexpected voice reply.",
      );
    return reply.payload as VoicePayload[T];
  }

  private scheduleRecovery(error?: unknown): void {
    if (this.stopped || this.recovery !== null || this.failurePending) return;
    this.connectionUncertain = true;
    this.patch({
      status: "RECONNECTING",
      voiceMessage: this.view.voiceMessage ?? voiceFailure(error),
    });
    this.failurePending = true;
    this.enqueue();
    if (this.retries >= this.dependencies.settings.maxVoiceRecoveryAttempts) {
      this.patch({
        status: "FAILED",
        voiceReference: this.view.voiceReference ?? reportError("voice", error),
      });
      return;
    }
    if (!this.available) return;
    this.retries += 1;
    this.recovery = setTimeout(() => {
      this.recovery = null;
      this.enqueue();
    }, this.dependencies.settings.voiceRecoveryIntervalMs);
  }

  private attachTrack(participantId: string, track: MediaStreamTrack): void {
    if (this.audio.has(participantId)) return;
    const stream = new MediaStream([track]);
    const audio = new Audio();
    audio.srcObject = stream;
    audio.autoplay = true;
    this.audio.set(participantId, audio);
    this.monitor(participantId, stream);
    this.play(audio);
  }

  private play(audio: HTMLAudioElement): void {
    void audio.play().then(
      () => {
        this.blockedAudio.delete(audio);
        this.emit();
      },
      (error: unknown) => {
        if (this.stopped || audio.srcObject === null) return;
        if (error instanceof DOMException)
          console.warn("Remote audio playback failed.", error.name);
        else console.error("Remote audio playback failed.");
        const explanation =
          error instanceof DOMException && error.name === "NotAllowedError"
            ? "Your browser blocked room audio. Select Enable audio to hear other participants."
            : error instanceof DOMException &&
                error.name === "NotSupportedError"
              ? "The browser cannot play this audio format."
              : "Room audio could not play. Select Enable audio to retry.";
        this.blockedAudio.set(
          audio,
          withReference(explanation, reportError("audio", error)),
        );
        this.emit();
      },
    );
  }

  private monitor(id: string, stream: MediaStream): void {
    this.monitors.get(id)?.stop();
    const monitor = new SpeakingMonitor(this.dependencies.settings);
    this.monitors.set(id, monitor);
    try {
      monitor.start(
        stream,
        (active) => {
          if (active) this.activity.add(id);
          else this.activity.delete(id);
          this.emit();
        },
        () => this.emit(),
      );
    } catch (error: unknown) {
      monitor.stop();
      if (error instanceof DOMException)
        console.warn("Voice analysis could not start.", error.name);
      else console.error("Voice analysis could not start.");
    }
    this.emit();
  }

  private removeAudio(id: string): void {
    const audio = this.audio.get(id);
    audio?.pause();
    if (audio) {
      audio.srcObject = null;
      this.blockedAudio.delete(audio);
    }
    this.audio.delete(id);
    this.monitors.get(id)?.stop();
    this.monitors.delete(id);
    this.activity.delete(id);
  }

  private resetAssignmentRetry(): void {
    if (this.assignmentRetry !== null) clearTimeout(this.assignmentRetry);
    this.assignmentRetry = null;
    this.assignmentBackoff = 0;
  }

  private closePeer(): void {
    this.resetAssignmentRetry();
    if (this.stopped && this.recovery !== null) clearTimeout(this.recovery);
    const peer = this.peer;
    this.peer = null;
    peer?.close();
    this.removeAudio(this.dependencies.participantId);
    this.published = false;
    this.connectionUncertain = false;
    this.lastMic = null;
    this.announced = false;
    this.emit();
  }
}
