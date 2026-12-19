import type { ErrorCode } from "@/shared/contracts/http";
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
  constructor(readonly code: ErrorCode) {
    super("Voice signaling failed.");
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

/**
 * Waits for browser ICE gathering so SDP can travel over the existing room
 * socket without exposing a separate ICE candidate endpoint.
 */
export function gatherCandidates(
  peer: RTCPeerConnection,
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const detach = () => {
      signal.removeEventListener("abort", changed);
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
      } else if (peer.iceGatheringState === "complete") {
        detach();
        resolve();
      }
    };
    peer.addEventListener("iceconnectionstatechange", changed);
    signal.addEventListener("abort", changed);
    peer.addEventListener("icegatheringstatechange", changed);
    peer.addEventListener("connectionstatechange", changed);
    changed();
  });
}
