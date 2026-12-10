import { EVENTS } from "../../../src/shared/ws";
import CustomError from "../../utility-types/error";
import {
  sfuFailure,
  type RealtimeSfuService,
  type SfuDescription,
} from "../../services/realtime-sfu";
import type ParticipantDirectory from "./directory";
import {
  AUDIO_RECEIVER_RECORD_TYPE,
  AUDIO_TRACK_NAME,
  audioReceiverRecordId,
  audioReceiverSchema,
  type RoomParticipant,
} from "./records";

export interface AudioSubscription {
  sessionId: string | null;
  sessionDescription: SfuDescription | null;
  tracks: Array<{ sessionId: string; trackName: string; mid: string }>;
}

/** Authoritative microphone publication and subscription state for one room. */
export default class RoomAudioSession {
  private queue: Promise<void> = Promise.resolve();
  private sfuClient: RealtimeSfuService | null = null;

  constructor(
    private readonly directory: ParticipantDirectory,
    private readonly createSfu: () => RealtimeSfuService,
  ) {}

  public async publishAudio(
    token: string,
    description: SfuDescription,
    mid: string,
    now: number,
  ) {
    const participant = await this.directory.authenticatedParticipant(
      token,
      now,
    );
    const sfu = this.sfu();
    const { sessionId } = await this.callSfu(() => sfu.createSession());
    const answer = await this.callSfu(() =>
      sfu.publishTracks(sessionId, description, [
        { mid, trackName: AUDIO_TRACK_NAME },
      ]),
    );
    participant.audioSessionId = sessionId;
    this.directory.writeParticipant(
      participant,
      this.directory.recordCreatedAt(participant.id),
    );
    this.directory.broadcastParticipant(
      EVENTS.PARTICIPANT_UPDATED,
      participant,
    );
    return { sessionId, sessionDescription: answer };
  }

  public subscribeAudio(
    token: string,
    restart: boolean,
    now: number,
  ): Promise<AudioSubscription> {
    return this.enqueue(() => this.subscribeAudioLocked(token, restart, now));
  }

  public answerAudioSubscription(
    token: string,
    sessionId: string,
    description: SfuDescription,
    now: number,
  ): Promise<void> {
    return this.enqueue(() =>
      this.answerAudioSubscriptionLocked(token, sessionId, description, now),
    );
  }

  public async updateMicrophoneMute(
    token: string,
    muted: boolean,
    now: number,
  ): Promise<void> {
    const participant = await this.directory.authenticatedParticipant(
      token,
      now,
    );
    await this.updateMicrophoneMuteForParticipant(participant, muted);
  }

  public async updateSpeaking(
    token: string,
    isSpeaking: boolean,
    now: number,
  ): Promise<void> {
    const participant = await this.directory.authenticatedParticipant(
      token,
      now,
    );
    if (participant.audioSessionId) {
      await this.updateSpeakingForParticipant(
        participant,
        isSpeaking && !participant.microphoneMuted,
      );
    }
  }

  public async updateMicrophoneMuteForParticipant(
    participant: RoomParticipant,
    muted: boolean,
  ): Promise<void> {
    participant.microphoneMuted = muted;
    if (muted) participant.isSpeaking = false;
    this.directory.writeParticipant(
      participant,
      this.directory.recordCreatedAt(participant.id),
    );
    this.directory.broadcastParticipant(
      EVENTS.PARTICIPANT_UPDATED,
      participant,
    );
  }

  public async updateSpeakingForParticipant(
    participant: RoomParticipant,
    isSpeaking: boolean,
  ): Promise<void> {
    if (participant.isSpeaking === isSpeaking) return;
    participant.isSpeaking = isSpeaking;
    this.directory.writeParticipant(
      participant,
      this.directory.recordCreatedAt(participant.id),
    );
    this.directory.broadcastParticipant(
      EVENTS.PARTICIPANT_UPDATED,
      participant,
    );
  }

  public async listAudioPublications(token: string, now: number) {
    await this.directory.authenticatedParticipant(token, now);
    return this.directory.participants().flatMap((participant) =>
      participant.audioSessionId === null
        ? []
        : [
            {
              participantId: participant.id,
              sessionId: participant.audioSessionId,
              muted: participant.microphoneMuted,
            },
          ],
    );
  }

  private async callSfu<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      throw sfuFailure(error);
    }
  }

  private sfu(): RealtimeSfuService {
    this.sfuClient ??= this.createSfu();
    return this.sfuClient;
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async subscribeAudioLocked(
    token: string,
    restart: boolean,
    now: number,
  ): Promise<AudioSubscription> {
    const participant = await this.directory.authenticatedParticipant(
      token,
      now,
    );
    const publications = this.directory
      .participants()
      .filter(
        (person) =>
          person.id !== participant.id &&
          person.presence === "active" &&
          person.audioSessionId !== null,
      )
      .flatMap((person) =>
        person.audioSessionId === null
          ? []
          : [{ sessionId: person.audioSessionId, trackName: AUDIO_TRACK_NAME }],
      );
    const receiverRecord = this.directory.repository
      .listRecords(AUDIO_RECEIVER_RECORD_TYPE)
      .find(
        (record) => record.recordId === audioReceiverRecordId(participant.id),
      );
    const current = audioReceiverSchema.safeParse(receiverRecord?.payload);
    if (publications.length === 0) {
      if (restart && current.success && receiverRecord) {
        this.directory.repository.deleteRecord(receiverRecord.recordId);
      }
      return {
        sessionId: restart
          ? null
          : current.success
            ? current.data.sessionId
            : null,
        sessionDescription: null,
        tracks: [],
      };
    }
    const existingIds =
      current.success && !restart ? current.data.publicationSessionIds : [];
    const newPublications = publications.filter(
      (publication) => !existingIds.includes(publication.sessionId),
    );
    if (!restart && current.success && newPublications.length === 0) {
      return {
        sessionId: current.data.sessionId,
        sessionDescription: null,
        tracks: [],
      };
    }
    if (!restart && current.success && current.data.pending) {
      throw new CustomError(
        409,
        "AUDIO_NEGOTIATION_PENDING",
        "A voice negotiation is still pending.",
      );
    }
    const sfu = this.sfu();
    const sessionId =
      current.success && !restart
        ? current.data.sessionId
        : (await this.callSfu(() => sfu.createSession())).sessionId;
    const result = await this.callSfu(() =>
      sfu.subscribeTracks(sessionId, restart ? publications : newPublications),
    );
    this.directory.repository.writeRecord({
      recordId: audioReceiverRecordId(participant.id),
      recordType: AUDIO_RECEIVER_RECORD_TYPE,
      payload: {
        sessionId,
        publicationSessionIds: restart
          ? publications.map((item) => item.sessionId)
          : [...existingIds, ...newPublications.map((item) => item.sessionId)],
        pending: true,
      },
      createdAt: now,
    });
    return { sessionId, ...result };
  }

  private async answerAudioSubscriptionLocked(
    token: string,
    sessionId: string,
    description: SfuDescription,
    now: number,
  ): Promise<void> {
    const participant = await this.directory.authenticatedParticipant(
      token,
      now,
    );
    const receiver = this.directory.repository
      .listRecords(AUDIO_RECEIVER_RECORD_TYPE)
      .find(
        (record) => record.recordId === audioReceiverRecordId(participant.id),
      );
    const parsed = audioReceiverSchema.safeParse(receiver?.payload);
    if (!receiver || !parsed.success || parsed.data.sessionId !== sessionId) {
      throw new CustomError(
        403,
        "AUDIO_SESSION_INVALID",
        "Audio session is no longer active.",
      );
    }
    if (!parsed.data.pending) return;
    await this.callSfu(() => this.sfu().renegotiate(sessionId, description));
    this.directory.repository.writeRecord({
      ...receiver,
      payload: { ...parsed.data, pending: false },
    });
  }
}
