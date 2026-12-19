import type { RealtimeSfuService } from "../worker/services/realtime-sfu";
import type { VoiceProviders } from "../worker/core/rooms/voice";

/**
 * A loopback-only provider boundary for real Room SQLite and WebSocket tests.
 * Browser tests substitute SDP handling because there is no external SFU.
 */
export function voiceFixture(
  closure: RealtimeSfuService["closeTracks"] = async () => undefined,
  beforeSubscribe: () => void | Promise<void> = () => undefined,
  findTrackMids: RealtimeSfuService["findTrackMids"] = async () => [],
  beforePublish: () => Promise<void> = async () => undefined,
  renegotiate: RealtimeSfuService["renegotiate"] = async () => undefined,
): VoiceProviders {
  return {
    sfu: () => ({
      createSession: async () => ({ sessionId: crypto.randomUUID() }),
      publishTracks: async () => {
        await beforePublish();
        return { type: "answer", sdp: "fixture-answer" };
      },
      subscribeTracks: async (_session, [publication]) => {
        await beforeSubscribe();
        return {
          sessionDescription: { type: "offer", sdp: "fixture-offer" },
          tracks: [{ ...publication, mid: "1" }],
        };
      },
      renegotiate,
      findTrackMids,
      closeTracks: closure,
    }),
    turn: () => ({
      createCredentials: async () => [
        {
          urls: "turn:fixture.invalid",
          username: "fixture-user",
          credential: "fixture-password",
        },
      ],
    }),
  };
}
