import { reportError } from "@/common/services/error-reporting";
import type { PublicSettings } from "@/shared/config/settings";
import type { VoiceSession } from "@/shared/contracts/domain";
import type { ErrorCode, Result } from "@/shared/contracts/http";
import type { VoiceReply, VoiceRequest } from "@/shared/contracts/realtime";
import type { MicStatus, VoiceStatus } from "@/shared/contracts/voice";
import MicrophoneService from "./microphone";
import { SpeakingMonitor } from "./speaking-monitor";

type VoicePayload = {
  [T in VoiceReply["type"]]: Extract<VoiceReply, { type: T }>["payload"];
};

type Capture = "pending" | "available" | "unavailable";
interface Subscription {
  mid: string;
  participantId: string;
  publicationId: string;
}

interface SubscriptionRetry {
  failures: number;
  nextAttempt: number;
}

export type CaptureIssue =
  "denied" | "missing" | "in-use" | "unavailable" | "disconnected";

export interface VoiceView {
  status: VoiceStatus;
  capture: Capture;
  captureIssue: CaptureIssue | null;
  captureReference?: string;
  voiceReference?: string;
  muted: boolean;
  audioBlocked: boolean;
  subscriptionUnavailable: boolean;
  published: boolean;
  subscribedParticipantIds: ReadonlySet<string>;
  speaking: ReadonlySet<string>;
}

interface VoiceDependencies {
  participantId: string;
  settings: PublicSettings;
  request: (request: VoiceRequest) => Promise<Result<VoiceReply, ErrorCode>>;
  update: (view: VoiceView) => void;
}

const MAX_ASSIGNMENT_BACKOFF_EXPONENT = 3;

class VoiceSignalingError extends Error {
  constructor(readonly code: ErrorCode) {
    super("Voice signaling failed.");
  }
}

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

function logVoiceFailure(message: string, error: unknown): void {
  if (error instanceof VoiceSignalingError) {
    console.warn(message, error.code);
  } else if (error instanceof DOMException) {
    console.warn(message, error.name);
  } else if (error instanceof Error) {
    console.error(message);
  } else {
    console.error(message + " Unexpected value.");
  }
}

/**
 * A single ICE server can fail while other candidates remain usable.
 * Only transport state changes trigger recovery during gathering.
 */
function needsRecovery(peer: RTCPeerConnection): boolean {
  return (
    peer.iceConnectionState === "failed" ||
    peer.connectionState === "failed" ||
    peer.connectionState === "disconnected"
  );
}

/**
 * Waits for browser ICE gathering so SDP can travel over the existing room
 * socket without exposing a separate ICE candidate endpoint.
 */
function gatherCandidates(
  peer: RTCPeerConnection,
  signal: AbortSignal,
  interrupt?: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const detach = () => {
      signal.removeEventListener("abort", changed);
      interrupt?.removeEventListener("abort", changed);
      peer.removeEventListener("iceconnectionstatechange", changed);
      peer.removeEventListener("icegatheringstatechange", changed);
      peer.removeEventListener("connectionstatechange", changed);
    };
    const changed = () => {
      if (
        signal.aborted ||
        peer.connectionState === "closed" ||
        needsRecovery(peer)
      ) {
        detach();
        reject(new VoiceSignalingError("UNAVAILABLE"));
      } else if (interrupt?.aborted || peer.iceGatheringState === "complete") {
        detach();
        resolve();
      }
    };
    peer.addEventListener("iceconnectionstatechange", changed);
    signal.addEventListener("abort", changed);
    interrupt?.addEventListener("abort", changed);
    peer.addEventListener("icegatheringstatechange", changed);
    peer.addEventListener("connectionstatechange", changed);
    changed();
  });
}

/**
 * Keeps all SDP exchanges on one queue, even when a microphone permission
 * prompt, publication event and reconnection arrive at the same time.
 */
export class VoiceConnection {
  private readonly microphone = new MicrophoneService();
  private readonly subscriptions = new Map<string, Subscription>();
  private readonly subscriptionRetries = new Map<string, SubscriptionRetry>();
  private readonly blockedAudio = new Set<HTMLAudioElement>();
  private readonly remoteTracks = new Map<string, MediaStreamTrack>();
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
  private subscriptionRetry: ReturnType<typeof setTimeout> | null = null;
  private retries = 0;
  private available = false;
  private readonly lifetime = new AbortController();

  private captureStarted = false;
  private published = false;
  private sessionState: "none" | "created" | "negotiated" = "none";
  private initialOffer: AbortController | null = null;
  private connectionUncertain = false;
  private sessions: VoiceSession[] = [];
  private lastMic: MicStatus | null = null;
  private lastStatus: VoiceStatus | null = null;
  private view: Pick<
    VoiceView,
    | "status"
    | "capture"
    | "captureIssue"
    | "muted"
    | "voiceReference"
    | "captureReference"
  > = {
    status: "CONNECTING",
    capture: "pending",
    captureIssue: null,
    muted: false,
  };

  constructor(private readonly dependencies: VoiceDependencies) {}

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
    this.emit();
    if (!available) return;
    if (this.initialOffer && this.remotePublications().length > 0)
      this.initialOffer.abort();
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
    if (this.view.status !== "FAILED" && !this.connectionUncertain) {
      this.subscriptionRetries.clear();
      this.emit();
      this.enqueue();
      return;
    }
    this.retries = 0;
    this.connectionUncertain = true;
    this.patch({ status: "RECONNECTING", voiceReference: undefined });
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
      subscriptionUnavailable: [...this.subscriptionRetries.values()].some(
        ({ failures }) =>
          failures > this.dependencies.settings.maxVoiceRecoveryAttempts,
      ),
      published: this.published,
      subscribedParticipantIds: new Set(this.audio.keys()),
    });
  }

  private enqueue(): void {
    this.queue = this.queue.then(async () => {
      if (this.stopped || this.recovery !== null) return;
      // Retire the failed publication in queue order. Keep the report pending
      // until a ready room socket returns the acknowledgement.
      if (this.failurePending) {
        if (this.peer) this.closePeer();
        if (!this.available || this.failureRetry !== null) return;
        try {
          await this.syncStatus("FAILED");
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
      if (!this.available || this.view.status === "FAILED") return;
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
    if (!this.peer) await this.createPeer();
    const peer = this.peer;
    if (!peer || !this.available || this.stopped) return;
    if (this.canNegotiate(peer)) {
      const sessions = this.sessions;
      await this.syncSubscriptions(peer);
      // A newer snapshot has its own queued reconciliation. Give its tracks
      // priority before preparing a microphone offer.
      if (this.stopped || !this.available || this.connectionUncertain) return;
      const microphone = this.microphone.currentStream();
      if (
        sessions === this.sessions &&
        this.canNegotiate(peer) &&
        microphone &&
        !this.published
      )
        await this.publish(peer, microphone);
    }
    if (this.sessionState !== "none") await this.syncAssignments();
    if (peer.connectionState === "connected") this.retries = 0;
  }

  /**
   * The first SDP exchange must connect before the next track mutation.
   */
  private canNegotiate(peer: RTCPeerConnection): boolean {
    return (
      this.sessionState !== "negotiated" || peer.connectionState === "connected"
    );
  }

  private async createPeer(): Promise<void> {
    this.connectionUncertain = false;
    const credentials = await this.request(
      { type: "voice.turn.credentials", payload: {} },
      "voice.turn.credentials.issued",
    );
    if (this.stopped || !this.available) return;
    this.installPeer(credentials.iceServers);
  }

  private installPeer(iceServers: RTCIceServer[]): void {
    const peer = new RTCPeerConnection({ iceServers });
    this.peer = peer;
    const onConnectionChange = () => {
      if (this.peer !== peer || this.failurePending) return;
      if (needsRecovery(peer)) {
        this.scheduleRecovery();
      } else if (
        peer.connectionState === "connected" &&
        this.view.status !== "CONNECTED"
      ) {
        this.patch({ status: "CONNECTED", voiceReference: undefined });
        this.enqueue();
      }
    };
    peer.addEventListener("connectionstatechange", onConnectionChange);
    peer.addEventListener("iceconnectionstatechange", onConnectionChange);
    peer.addEventListener("track", ({ track, transceiver }) => {
      if (
        this.peer !== peer ||
        track.kind !== "audio" ||
        transceiver.mid === null
      )
        return;
      this.remoteTracks.set(transceiver.mid, track);
      this.attachTrack(transceiver.mid);
    });
  }

  /**
   * The negotiation queue creates one SFU session at the first media request.
   * Publishers have a gathered offer by then. Listeners need the session
   * first because the SFU generates their offer.
   */
  private async ensureSession(): Promise<void> {
    if (this.sessionState !== "none") return;
    await this.request(
      { type: "voice.connect", payload: {} },
      "voice.connected",
    );
    this.sessionState = "created";
    if (!this.failurePending && this.view.status !== "RECONNECTING")
      this.patch({ status: "CONNECTING" });
  }

  private async publish(
    peer: RTCPeerConnection,
    stream: MediaStream,
  ): Promise<void> {
    const track = stream
      .getAudioTracks()
      .find(({ readyState }) => readyState === "live");
    if (!track) return;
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
    const preparation =
      this.sessionState === "none" ? new AbortController() : null;
    this.initialOffer = preparation;
    try {
      await peer.setLocalDescription(await peer.createOffer());
      await gatherCandidates(peer, this.lifetime.signal, preparation?.signal);
    } finally {
      this.initialOffer = null;
    }
    if (this.stopped) return;
    if (preparation?.signal.aborted) {
      // The remote publication already queued another pass. Discard only
      // this unsent offer, preserving capture, mute and the TURN configuration.
      const { iceServers } = peer.getConfiguration();
      this.peer = null;
      peer.close();
      this.installPeer(iceServers ?? []);
      return;
    }
    if (transceiver.mid === null || !peer.localDescription?.sdp)
      throw new VoiceSignalingError("UNAVAILABLE");
    await this.ensureSession();
    const payload = await this.request(
      {
        type: "voice.publish",
        payload: {
          mid: transceiver.mid,
          description: { type: "offer", sdp: peer.localDescription.sdp },
        },
      },
      "voice.published",
    );
    await peer.setRemoteDescription(payload.description);
    // Room exit can race the browser applying the answer.
    if (this.stopped) return;
    this.published = true;
    this.sessionState = "negotiated";
    this.monitor(this.dependencies.participantId, stream);
    if (peer.connectionState === "connected") this.enqueue();
  }

  private remotePublications(): VoiceSession[] {
    return this.sessions.filter(
      ({ participantId, publicationId }) =>
        participantId !== this.dependencies.participantId &&
        publicationId !== null,
    );
  }

  private async syncSubscriptions(peer: RTCPeerConnection): Promise<void> {
    const wanted = this.remotePublications();
    // Retire stale retries and tracks before negotiating replacements. Audio
    // is keyed by participant, so an old track could mask the new one.
    for (const publicationId of this.subscriptionRetries.keys()) {
      if (!wanted.some((session) => session.publicationId === publicationId))
        this.subscriptionRetries.delete(publicationId);
    }
    for (const [publicationId, current] of this.subscriptions) {
      if (wanted.some((session) => session.publicationId === publicationId))
        continue;
      this.subscriptions.delete(publicationId);
      this.remoteTracks.get(current.mid)?.stop();
      this.remoteTracks.delete(current.mid);
      this.removeAudio(current.participantId);
      await this.request(
        {
          type: "voice.subscribe",
          payload: {
            participantId: current.participantId,
            publicationId,
            remove: true,
          },
        },
        "voice.subscribed",
      );
    }

    // Keep healthy subscriptions while retrying individual rejected tracks.
    for (const { participantId, publicationId } of wanted) {
      if (!publicationId || this.subscriptions.has(publicationId)) continue;
      const retry = this.subscriptionRetries.get(publicationId);
      if (retry && retry.nextAttempt > performance.now()) continue;
      await this.ensureSession();
      try {
        await this.subscribe(peer, participantId, publicationId);
        this.subscriptionRetries.delete(publicationId);
      } catch (error: unknown) {
        // A late rejection must not recreate retry state after room exit.
        if (this.stopped) return;
        if (!(error instanceof VoiceSignalingError)) throw error;
        if (error.code === "FORBIDDEN") {
          reportError("subscription", error);
          console.warn("Voice subscription was rejected.", error.code);
          this.subscriptionRetries.delete(publicationId);
          continue;
        }
        if (error.code !== "NOT_FOUND") throw error;
        console.warn("Voice subscription could not be restored.", error.code);
        const failures = (retry?.failures ?? 0) + 1;
        if (failures === 1) reportError("subscription", error);
        this.subscriptionRetries.set(publicationId, {
          failures,
          nextAttempt:
            failures > this.dependencies.settings.maxVoiceRecoveryAttempts
              ? Infinity
              : performance.now() +
                this.dependencies.settings.voiceRecoveryIntervalMs,
        });
        continue;
      }
      if (peer.connectionState !== "connected") break;
    }
    this.scheduleSubscriptionRetry();
    this.emit();
  }

  private scheduleSubscriptionRetry(): void {
    if (this.subscriptionRetry !== null) clearTimeout(this.subscriptionRetry);
    this.subscriptionRetry = null;
    const nextAttempt = Math.min(
      ...[...this.subscriptionRetries.values()].map(
        ({ nextAttempt }) => nextAttempt,
      ),
    );
    if (!Number.isFinite(nextAttempt)) return;
    this.subscriptionRetry = setTimeout(
      () => {
        this.subscriptionRetry = null;
        this.enqueue();
      },
      Math.max(0, nextAttempt - performance.now()),
    );
  }

  private async subscribe(
    peer: RTCPeerConnection,
    participantId: string,
    publicationId: string,
  ): Promise<void> {
    const payload = await this.request(
      {
        type: "voice.subscribe",
        payload: { participantId, publicationId, remove: false },
      },
      "voice.subscribed",
    );
    if (!payload) throw new VoiceSignalingError("UNAVAILABLE");
    this.subscriptions.set(publicationId, {
      participantId,
      publicationId,
      mid: payload.mid,
    });
    await peer.setRemoteDescription(payload.description);
    await peer.setLocalDescription(await peer.createAnswer());
    await gatherCandidates(peer, this.lifetime.signal);
    if (!peer.localDescription?.sdp)
      throw new VoiceSignalingError("UNAVAILABLE");
    await this.request(
      {
        type: "voice.renegotiate",
        payload: {
          description: { type: "answer", sdp: peer.localDescription.sdp },
        },
      },
      "voice.renegotiated",
    );
    this.sessionState = "negotiated";
    this.attachTrack(payload.mid);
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
    await this.syncMute().catch(retryAssignment);
    if (!this.failurePending && this.available && !this.stopped)
      await this.syncStatus(this.view.status).catch(retryAssignment);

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
    if (this.lastMic !== micStatus) {
      // Invalidate the earlier acknowledgement before sending. The desired
      // value can change back to it while this request is awaiting a reply.
      this.lastMic = null;
      await this.request(
        { type: "voice.mute", payload: { micStatus } },
        "voice.mute.updated",
      );
      this.lastMic = micStatus;
    }
  }

  private async syncStatus(status: VoiceStatus): Promise<void> {
    if (this.lastStatus === status) return;
    this.lastStatus = null;
    await this.request(
      { type: "voice.status", payload: { status } },
      "voice.status.updated",
    );
    this.lastStatus = status;
  }

  private async request<T extends VoiceReply["type"]>(
    request: VoiceRequest,
    expected: T,
  ): Promise<VoicePayload[T]> {
    if (!this.available || this.stopped)
      throw new VoiceSignalingError("UNAVAILABLE");
    const [reply, error] = await this.dependencies.request(request);
    if (!reply) throw new VoiceSignalingError(error);
    if (this.stopped || reply.type !== expected)
      throw new VoiceSignalingError("UNAVAILABLE");
    return reply.payload as VoicePayload[T];
  }

  private scheduleRecovery(error?: unknown): void {
    if (this.stopped || this.recovery !== null || this.failurePending) return;
    this.connectionUncertain = true;
    this.patch({
      status: "RECONNECTING",
      voiceReference: this.view.voiceReference ?? reportError("voice", error),
    });
    if (this.retries >= this.dependencies.settings.maxVoiceRecoveryAttempts) {
      this.failurePending = true;
      this.patch({ status: "FAILED" });
      this.enqueue();
      return;
    }
    if (!this.available) return;
    this.retries += 1;
    this.recovery = setTimeout(() => {
      this.recovery = null;
      this.enqueue();
    }, this.dependencies.settings.voiceRecoveryIntervalMs);
  }

  private attachTrack(mid: string): void {
    const subscription = [...this.subscriptions.values()].find(
      (entry) => entry.mid === mid,
    );
    const track = this.remoteTracks.get(mid);
    if (!subscription || !track || this.audio.has(subscription.participantId))
      return;
    const stream = new MediaStream([track]);
    const audio = new Audio();
    audio.srcObject = stream;
    audio.autoplay = true;
    this.audio.set(subscription.participantId, audio);
    this.monitor(subscription.participantId, stream);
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
        reportError("audio", error);
        this.blockedAudio.add(audio);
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
    if (this.subscriptionRetry !== null) clearTimeout(this.subscriptionRetry);
    this.subscriptionRetry = null;
    this.subscriptionRetries.clear();
    if (this.recovery !== null) clearTimeout(this.recovery);
    this.recovery = null;
    const peer = this.peer;
    this.peer = null;
    peer?.close();
    for (const id of this.monitors.keys()) this.removeAudio(id);
    for (const track of this.remoteTracks.values()) track.stop();
    this.remoteTracks.clear();
    this.subscriptions.clear();
    this.published = false;
    this.sessionState = "none";
    this.lastMic = null;
    this.lastStatus = null;
    this.emit();
  }
}
