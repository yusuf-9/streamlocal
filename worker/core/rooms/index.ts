import { DurableObject } from "cloudflare:workers";
import Config from "../config";
import SessionService from "../auth";
import type { Env } from "../../types";
import { CloudflareRealtimeSfu } from "../../services/realtime-sfu";
import RoomRepository from "./repository";
import ParticipantDirectory from "./directory";
import RoomMembership from "./membership";
import RoomAudioSession, { type AudioSubscription } from "./audio-session";
import RoomChat from "./chat";
import RoomSocket from "./socket";
import RoomVideo from "./video";
import {
  R2PrivateStorage,
  UnavailableObjectStorage,
  type PrivateObjectStorage,
} from "../../services/r2-storage";

export type { RoomAccess, RoomStatusView } from "./membership";

/** Authoritative coordinator for one room. All room mutations run through here. */
export class Room extends DurableObject<Env> {
  private readonly membership: RoomMembership;
  private readonly audio: RoomAudioSession;
  private readonly chat: RoomChat;
  private readonly sockets: RoomSocket;
  private readonly directory: ParticipantDirectory;
  private readonly video: RoomVideo;

  constructor(
    ctx: DurableObjectState,
    env: Env,
    clock: () => number = () => Date.now(),
  ) {
    super(ctx, env);
    const config = new Config(env);
    const repository = new RoomRepository(ctx.storage.sql);
    const sessions = new SessionService(config.jwt.secret);
    this.directory = new ParticipantDirectory(
      config,
      repository,
      sessions,
      ctx,
      clock,
    );
    this.membership = new RoomMembership(
      config,
      repository,
      sessions,
      this.directory,
    );
    this.audio = new RoomAudioSession(this.directory, () => {
      const currentFetch: typeof fetch = (input, init) => fetch(input, init);
      return new CloudflareRealtimeSfu(config, currentFetch);
    });
    this.chat = new RoomChat(this.directory);
    this.video = new RoomVideo(
      this.directory,
      objectStorage(env, config, clock),
    );
    this.directory.videoView = () => this.video.view();
    this.directory.onHostRemoved = () => this.video.onHostRemoved();
    this.directory.onHostActivated = (participant) =>
      this.video.onHostActivated(participant);
    this.directory.onRoomExpired = () => this.video.onRoomExpired();
    this.directory.mediaDeadlines = () => this.video.deadlines();
    this.directory.onAlarm = () => this.video.onAlarm();
    this.sockets = new RoomSocket(
      sessions,
      this.directory,
      this.membership,
      this.audio,
      this.chat,
      this.video,
    );
  }

  public initializeDevelopmentRoom(roomId: string): Promise<void> {
    return this.membership.initializeDevelopmentRoom(roomId);
  }

  public createRoom(roomId: string, displayName: string, now: number) {
    return this.membership.createRoom(roomId, displayName, now);
  }

  public getStatus(now: number) {
    return this.membership.getStatus(now);
  }

  public join(displayName: string, now: number, microphoneAvailable = false) {
    return this.membership.join(displayName, now, microphoneAvailable);
  }

  public restore(token: string, now: number) {
    return this.membership.restore(token, now);
  }

  public renew(token: string, now: number) {
    return this.membership.renew(token, now);
  }

  public leave(token: string, now: number): Promise<void> {
    return this.membership.leave(token, now);
  }

  public publishAudio(
    token: string,
    description: Parameters<RoomAudioSession["publishAudio"]>[1],
    mid: string,
    now: number,
  ) {
    return this.audio.publishAudio(token, description, mid, now);
  }

  public subscribeAudio(
    token: string,
    restart: boolean,
    now: number,
  ): Promise<AudioSubscription> {
    return this.audio.subscribeAudio(token, restart, now);
  }

  public answerAudioSubscription(
    token: string,
    sessionId: string,
    description: Parameters<RoomAudioSession["answerAudioSubscription"]>[2],
    now: number,
  ): Promise<void> {
    return this.audio.answerAudioSubscription(
      token,
      sessionId,
      description,
      now,
    );
  }

  public updateMicrophoneMute(
    token: string,
    muted: boolean,
    now: number,
  ): Promise<void> {
    return this.audio.updateMicrophoneMute(token, muted, now);
  }

  public updateSpeaking(
    token: string,
    isSpeaking: boolean,
    now: number,
  ): Promise<void> {
    return this.audio.updateSpeaking(token, isSpeaking, now);
  }

  public listAudioPublications(token: string, now: number) {
    return this.audio.listAudioPublications(token, now);
  }

  public chatHistory(token: string, cursor: string | null, now: number) {
    return this.chat.history(token, cursor, now);
  }

  public sendChatMessage(
    token: string,
    rawText: string,
    clientMessageId: string,
    now: number,
  ) {
    return this.chat.send(token, rawText, clientMessageId, now);
  }

  public fetch(request: Request): Promise<Response> {
    return this.sockets.fetch(request);
  }

  public webSocketMessage(
    socket: WebSocket,
    data: string | ArrayBuffer,
  ): Promise<void> {
    return this.sockets.webSocketMessage(socket, data);
  }

  public webSocketClose(socket: WebSocket): Promise<void> {
    return this.sockets.webSocketClose(socket);
  }

  public webSocketError(socket: WebSocket): Promise<void> {
    return this.sockets.webSocketError(socket);
  }

  public alarm(): Promise<void> {
    return this.directory.alarm();
  }

  public createVideo(
    token: string,
    input: Parameters<RoomVideo["create"]>[1],
    now: number,
  ) {
    return this.video.create(token, input, now);
  }

  public videoProgress(
    token: string,
    videoId: string,
    playlist: string,
    now: number,
  ) {
    return this.video.progress(token, videoId, playlist, now);
  }

  public completeVideo(
    token: string,
    videoId: string,
    playlist: string,
    now: number,
  ) {
    return this.video.complete(token, videoId, playlist, now);
  }

  public resumeVideo(
    token: string,
    videoId: string,
    fingerprint: string,
    now: number,
  ) {
    return this.video.resume(token, videoId, fingerprint, now);
  }

  public authorizeMedia(
    token: string,
    videoId: string,
    objectName: string,
    now: number,
  ) {
    return this.video.authorize(token, videoId, objectName, now);
  }
}

function objectStorage(
  env: Env,
  config: Config,
  clock: () => number,
): PrivateObjectStorage {
  return env.MEDIA
    ? new R2PrivateStorage(env.MEDIA, config, clock)
    : new UnavailableObjectStorage();
}
