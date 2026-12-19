import type { Room, RoomSnapshot } from "../../../src/shared/contracts/domain";
import type { Playback } from "./playback";
import type { RoomRepository } from "./repository";
import type { RoomUpload } from "./upload";
import type { VoiceRepository } from "./voice-repository";

/**
 * Reads public room state synchronously from the committed connection state.
 */
export class RoomSnapshots {
  constructor(
    private readonly repository: Pick<
      RoomRepository,
      "participants" | "chatMessages" | "playback"
    >,
    private readonly upload: Pick<RoomUpload, "snapshot">,
    private readonly playback: Pick<Playback, "reports">,
    private readonly voiceRepository: Pick<VoiceRepository, "snapshot">,
  ) {}

  /**
   * Builds the first frame payload for the authenticated participant.
   */
  forParticipant(room: Room, selfParticipantId: string): RoomSnapshot {
    return {
      room,
      selfParticipantId,
      participants: this.repository.participants(),
      messages: this.repository.chatMessages(),
      ...(this.upload.snapshot() ?? {
        video: null,
        upload: null,
        playback: this.repository.playback(),
      }),
      participantPlaybacks: this.playback.reports(),
      voiceSessions: this.voiceRepository.snapshot(),
    };
  }
}
