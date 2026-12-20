import { ERROR_MESSAGES, type ErrorCode } from "@/shared/contracts/http";
import type { VoiceReply, VoiceRequest } from "@/shared/contracts/realtime";

export type VoicePayload = {
  [T in VoiceReply["type"]]: Extract<VoiceReply, { type: T }>["payload"];
};

export type SignalVoice = <T extends VoiceReply["type"]>(
  request: VoiceRequest,
  expected: T,
) => Promise<VoicePayload[T]>;

/**
 * Pass the stable application code through negotiation without retaining SDP.
 */
export class VoiceSignalingError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly detail?: string,
  ) {
    super(detail ?? ERROR_MESSAGES[code]);
  }
}

/**
 * Report only known failure categories. Raw exception messages can contain
 * provider details or session descriptions.
 */
export function logVoiceFailure(message: string, error: unknown): void {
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
export function needsRecovery(peer: RTCPeerConnection): boolean {
  return (
    peer.iceConnectionState === "failed" ||
    peer.connectionState === "failed" ||
    peer.connectionState === "disconnected"
  );
}

const PREFERRED_WAIT_MS = 1_500;
const MAX_WAIT_MS = 10_000;

interface CandidateTimes {
  hostMs?: number;
  srflxMs?: number;
  relayMs?: number;
  prflxMs?: number;
}

/**
 * Inspect the SDP we can actually send. Pooled candidates may already be
 * present before listeners attach. Retain only first-observed timings.
 */
function observeCandidates(
  sdp: string,
  times: CandidateTimes,
  elapsed: number,
): boolean {
  let found = false;
  for (const line of sdp.split(/\r?\n/u)) {
    if (!line.startsWith("a=candidate:")) continue;
    const type = line.split(/\s+/u)[7];
    if (
      type === "host" ||
      type === "srflx" ||
      type === "relay" ||
      type === "prflx"
    ) {
      times[`${type}Ms`] ??= elapsed;
      found = true;
    }
  }
  return found;
}

/**
 * Prefer both direct and relay paths, then accept either after a short wait.
 * The deadlines only govern SDP gathering, never the subsequent connection.
 */
export function gatherCandidates(
  peer: RTCPeerConnection,
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const times: CandidateTimes = {};
    const events = [
      "icecandidate",
      "iceconnectionstatechange",
      "icegatheringstatechange",
      "connectionstatechange",
    ];
    let acceptSinglePath = false;
    let deadlineReached = false;
    const changed = () => {
      const elapsed = performance.now() - started;
      const description = peer.localDescription;
      const found = observeCandidates(
        description?.sdp ?? "",
        times,
        Math.round(elapsed),
      );
      const direct = times.srflxMs !== undefined;
      const relay = times.relayMs !== undefined;
      const failed =
        signal.aborted ||
        peer.connectionState === "closed" ||
        needsRecovery(peer);
      const ready =
        peer.iceGatheringState === "complete" ||
        (direct && relay) ||
        (acceptSinglePath && (direct || relay)) ||
        deadlineReached;
      if (!failed && !ready) return;

      clearTimeout(preferred);
      clearTimeout(maximum);
      signal.removeEventListener("abort", changed);
      for (const event of events) peer.removeEventListener(event, changed);
      console.debug("Voice ICE gathering", {
        description: description?.type,
        elapsedMs: Math.round(elapsed),
        ...times,
        outcome: failed ? "interrupted" : found ? "ready" : "empty",
      });
      if (failed || !found)
        reject(
          new VoiceSignalingError(
            "UNAVAILABLE",
            failed
              ? "Voice connection setup was interrupted."
              : "The browser found no network route for voice.",
          ),
        );
      else resolve();
    };
    const preferred = setTimeout(() => {
      acceptSinglePath = true;
      changed();
    }, PREFERRED_WAIT_MS);
    const maximum = setTimeout(() => {
      deadlineReached = true;
      changed();
    }, MAX_WAIT_MS);
    for (const event of events) peer.addEventListener(event, changed);
    signal.addEventListener("abort", changed);
    changed();
  });
}

/**
 * Describe the failed signaling step without passing SDP or provider
 * exception text into the room view.
 */
export function voiceFailure(error: unknown): string {
  if (error instanceof VoiceSignalingError) {
    if (error.detail) return error.detail;
    if (error.code === "NOT_FOUND")
      return "The requested voice stream could not be found.";
    if (error.code !== "UNAVAILABLE") return ERROR_MESSAGES[error.code];
  }
  if (error instanceof DOMException) {
    switch (error.name) {
      case "NotSupportedError":
        return "This browser does not support the requested voice format.";
      case "InvalidStateError":
        return "The voice connection was no longer ready for this request.";
      case "OperationError":
        return "The browser could not negotiate the voice connection.";
      case "TimeoutError":
        return "The voice connection timed out.";
    }
  }
  return "Voice connection failed. Retry voice or continue listening.";
}
