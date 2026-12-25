import { reportError, withReference } from "@/common/services/error-reporting";
import type { PublicSettings } from "@/shared/config/settings";
import type { VoiceSession } from "@/shared/contracts/domain";
import {
  gatherCandidates,
  logVoiceFailure,
  voiceFailure,
  needsRecovery,
  VoiceSignalingError,
  type SignalVoice,
} from "./voice-transport";

// Leave room for publication, chat and playback inside the 16-command socket limit.
const MAX_RECEIVER_REQUESTS = 8;

interface ReceiverDependencies {
  settings: PublicSettings;
  request: SignalVoice;
  iceServers: () => Promise<RTCIceServer[]>;
  attach: (participantId: string, track: MediaStreamTrack) => void;
  detach: (participantId: string) => void;
  changed: () => void;
}

interface Stream {
  participantId: string;
  publicationId: string;
  failures: number;
  message?: string;
  retry?: ReturnType<typeof setTimeout>;
  attempt?: Attempt;
}

export type ReceiverState =
  "CREATING" | "SUBSCRIBING" | "CONNECTED" | "RECONNECTING" | "FAILED";

interface Attempt {
  id?: string;
  lifetime: AbortController;
  peer?: RTCPeerConnection;
  track?: MediaStreamTrack;
  confirmed: boolean;
  reported: boolean;
  reportRetry?: ReturnType<typeof setTimeout>;
}

interface Removal {
  publicationId: string;
  subscriptionId: string;
}

/**
 * Each publication owns an independent transport and retry budget. The
 * attempt ID prevents late answers or removals crossing a replacement.
 */
export class VoiceReceivers {
  private readonly streams = new Map<string, Stream>();
  private readonly removals = new Map<string, Removal>();
  private readonly waiting: Array<() => void> = [];
  private inFlight = 0;
  private removing = false;
  private cleanupTimer?: ReturnType<typeof setTimeout>;
  private available = false;
  private stopped = false;

  constructor(private readonly dependencies: ReceiverDependencies) {}

  /** Derive each row independently. Track attachment can precede connectivity. */
  get states(): ReadonlyMap<string, ReceiverState> {
    const states = new Map<string, ReceiverState>();
    for (const stream of this.streams.values()) {
      const { attempt, participantId, failures } = stream;
      if (failures > this.dependencies.settings.maxVoiceRecoveryAttempts)
        states.set(participantId, "FAILED");
      else if (
        attempt?.confirmed &&
        attempt.track &&
        attempt.peer?.connectionState === "connected"
      )
        states.set(participantId, "CONNECTED");
      else if (failures) states.set(participantId, "RECONNECTING");
      else states.set(participantId, attempt?.id ? "SUBSCRIBING" : "CREATING");
    }
    return states;
  }
  get failureMessage(): string | undefined {
    return [...this.streams.values()].find(
      (stream) =>
        stream.failures > this.dependencies.settings.maxVoiceRecoveryAttempts,
    )?.message;
  }
  get unavailable(): boolean {
    return [...this.streams.values()].some(
      (stream) =>
        stream.failures > this.dependencies.settings.maxVoiceRecoveryAttempts,
    );
  }

  /**
   * Preserve established audio during socket loss. On restoration retire
   * removed publications before attaching replacements for the same person.
   */
  synchronize(available: boolean, sessions: VoiceSession[]): void {
    this.available = available;
    if (!available || this.stopped) return;
    const ready = sessions.filter(
      (s) => s.status === "CONNECTED" && s.publicationId,
    );
    const wanted = new Set(ready.map((session) => session.publicationId));
    for (const stream of this.streams.values()) {
      if (wanted.has(stream.publicationId)) continue;
      this.streams.delete(stream.publicationId);
      clearTimeout(stream.retry);
      this.close(stream, true);
    }
    for (const { participantId, publicationId } of ready) {
      if (!publicationId) continue;
      const stream = this.streams.get(publicationId) ?? {
        participantId,
        publicationId,
        failures: 0,
      };
      this.streams.set(publicationId, stream);
      this.start(stream);
      if (stream.attempt) this.reportConnected(stream, stream.attempt);
    }
    this.flushRemovals();
    this.dependencies.changed();
  }

  /** Retry only failed receivers without disrupting active audio. */
  retry(): void {
    for (const stream of this.streams.values()) {
      if (stream.attempt) continue;
      clearTimeout(stream.retry);
      stream.retry = undefined;
      stream.failures = 0;
      this.start(stream);
    }
  }

  /** Room departure owns server cleanup. Cancel local waits and timers. */
  dispose(): void {
    this.stopped = true;
    clearTimeout(this.cleanupTimer);
    this.removals.clear();
    for (const stream of this.streams.values()) {
      clearTimeout(stream.retry);
      this.close(stream, false);
    }
    this.streams.clear();
  }

  private start(stream: Stream): void {
    if (
      !this.available ||
      this.stopped ||
      stream.attempt ||
      stream.retry !== undefined ||
      stream.failures > this.dependencies.settings.maxVoiceRecoveryAttempts
    )
      return;
    const attempt: Attempt = {
      lifetime: new AbortController(),
      confirmed: false,
      reported: false,
    };
    stream.attempt = attempt;
    this.dependencies.changed();
    void this.negotiate(stream, attempt).catch((error: unknown) =>
      this.fail(stream, attempt, error),
    );
  }

  /**
   * Only a request awaiting its WebSocket reply holds a slot. ICE gathering
   * and playback cannot delay another stream's signaling.
   */
  private async withSlot<T>(
    signal: AbortSignal,
    send: () => Promise<T>,
  ): Promise<T> {
    if (this.inFlight < MAX_RECEIVER_REQUESTS) this.inFlight++;
    else await new Promise<void>((resolve) => this.waiting.push(resolve));
    try {
      signal.throwIfAborted();
      return await send();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.inFlight--;
    }
  }

  private async negotiate(stream: Stream, attempt: Attempt): Promise<void> {
    const { signal } = attempt.lifetime;
    const iceServers = await this.dependencies.iceServers();
    signal.throwIfAborted();
    const peer = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 1 });
    attempt.peer = peer;
    const changed = () => {
      if (signal.aborted) return;
      if (needsRecovery(peer))
        this.fail(
          stream,
          attempt,
          new VoiceSignalingError(
            "UNAVAILABLE",
            "The incoming voice connection was lost.",
          ),
        );
      else if (attempt.confirmed && peer.connectionState === "connected") {
        this.reportConnected(stream, attempt);
        this.dependencies.changed();
      }
    };
    peer.addEventListener("connectionstatechange", changed, { signal });
    peer.addEventListener("iceconnectionstatechange", changed, { signal });
    const { participantId, publicationId } = stream;
    const { subscriptionId } = await this.withSlot(signal, () =>
      this.dependencies.request(
        {
          type: "voice.subscriber.session.create",
          payload: { participantId, publicationId },
        },
        "voice.subscriber.session.created",
      ),
    );
    signal.throwIfAborted();
    attempt.id = subscriptionId;
    this.dependencies.changed();
    const offer = await this.withSlot(signal, () =>
      this.dependencies.request(
        {
          type: "voice.subscriber.offer.request",
          payload: { publicationId, subscriptionId },
        },
        "voice.subscriber.offer",
      ),
    );
    signal.throwIfAborted();
    peer.addEventListener(
      "track",
      ({ track, transceiver }) => {
        if (
          signal.aborted ||
          track.kind !== "audio" ||
          transceiver.mid !== offer.mid
        )
          return;
        attempt.track = track;
        this.dependencies.attach(participantId, track);
        this.dependencies.changed();
      },
      { signal },
    );
    await peer.setRemoteDescription(offer.description);
    signal.throwIfAborted();
    await peer.setLocalDescription(await peer.createAnswer());
    await gatherCandidates(peer, signal);
    signal.throwIfAborted();
    const sdp = peer.localDescription?.sdp;
    if (!sdp)
      throw new VoiceSignalingError(
        "UNAVAILABLE",
        "The browser did not create a voice answer.",
      );
    await this.withSlot(signal, () =>
      this.dependencies.request(
        {
          type: "voice.subscriber.answer",
          payload: {
            publicationId,
            subscriptionId,
            description: { type: "answer", sdp },
          },
        },
        "voice.subscriber.answer.accepted",
      ),
    );
    signal.throwIfAborted();
    attempt.confirmed = true;
    changed();
  }

  /**
   * Connectivity reports are idempotent. Losing a reply or the room socket
   * never requires replacing a functioning receiver.
   */
  private reportConnected(stream: Stream, attempt: Attempt): void {
    if (
      !this.available ||
      attempt.reported ||
      attempt.reportRetry !== undefined ||
      !attempt.id ||
      !attempt.confirmed ||
      attempt.peer?.connectionState !== "connected"
    )
      return;
    attempt.reported = true;
    const { signal } = attempt.lifetime;
    const payload = {
      publicationId: stream.publicationId,
      subscriptionId: attempt.id,
    };
    void this.withSlot(signal, () =>
      this.dependencies.request(
        { type: "voice.subscriber.connected", payload },
        "voice.subscriber.connected.ack",
      ),
    ).then(
      () => {
        if (signal.aborted) return;
        stream.failures = 0;
        this.dependencies.changed();
      },
      (error: unknown) => {
        if (signal.aborted) return;
        if (
          error instanceof VoiceSignalingError &&
          error.code === "FORBIDDEN"
        ) {
          this.fail(stream, attempt, error);
          return;
        }
        logVoiceFailure("Voice receiver status update failed.", error);
        attempt.reported = false;
        if (!this.available) return;
        attempt.reportRetry = setTimeout(() => {
          attempt.reportRetry = undefined;
          this.reportConnected(stream, attempt);
        }, this.dependencies.settings.voiceRecoveryIntervalMs);
      },
    );
  }

  private fail(stream: Stream, attempt: Attempt, error: unknown): void {
    if (this.stopped || stream.attempt !== attempt) return;
    const denied =
      error instanceof VoiceSignalingError && error.code === "FORBIDDEN";
    const rejected =
      error instanceof VoiceSignalingError && error.code === "NOT_FOUND";
    this.close(stream, !denied && !rejected);
    logVoiceFailure("Voice subscription failed.", error);
    if (denied) {
      stream.failures = this.dependencies.settings.maxVoiceRecoveryAttempts + 1;
    } else if (
      this.available &&
      ++stream.failures <= this.dependencies.settings.maxVoiceRecoveryAttempts
    ) {
      stream.retry = setTimeout(() => {
        stream.retry = undefined;
        this.start(stream);
      }, this.dependencies.settings.voiceRecoveryIntervalMs);
    }
    if (stream.failures > this.dependencies.settings.maxVoiceRecoveryAttempts)
      stream.message = withReference(
        voiceFailure(error),
        reportError("subscription", error),
      );
    this.dependencies.changed();
  }

  private close(stream: Stream, remove: boolean): void {
    const attempt = stream.attempt;
    if (!attempt) return;
    stream.attempt = undefined;
    clearTimeout(attempt.reportRetry);
    attempt.lifetime.abort();
    attempt.peer?.close();
    attempt.track?.stop();
    this.dependencies.detach(stream.participantId);
    if (remove && attempt.id) {
      this.removals.set(attempt.id, {
        publicationId: stream.publicationId,
        subscriptionId: attempt.id,
      });
      this.flushRemovals();
    }
  }

  /**
   * A lost removal acknowledgement is safe to retry by attempt ID. Never
   * block new streams on cleanup or send it after leaving the room.
   */
  private flushRemovals(): void {
    if (
      this.stopped ||
      !this.available ||
      this.removing ||
      this.cleanupTimer !== undefined
    )
      return;
    const [next] = this.removals.values();
    if (!next) return;
    this.removing = true;
    void this.dependencies
      .request(
        { type: "voice.subscriber.session.close", payload: next },
        "voice.subscriber.session.closed",
      )
      .then(
        () => {
          this.removing = false;
          this.removals.delete(next.subscriptionId);
          this.flushRemovals();
        },
        (error: unknown) => {
          this.removing = false;
          if (this.stopped) return;
          logVoiceFailure("Voice receiver cleanup failed.", error);
          if (
            error instanceof VoiceSignalingError &&
            error.code === "FORBIDDEN"
          ) {
            this.removals.delete(next.subscriptionId);
            this.flushRemovals();
            return;
          }
          this.cleanupTimer = setTimeout(() => {
            this.cleanupTimer = undefined;
            this.flushRemovals();
          }, this.dependencies.settings.voiceRecoveryIntervalMs);
        },
      );
  }
}
