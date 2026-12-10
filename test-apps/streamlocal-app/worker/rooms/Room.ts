import { DurableObject } from "cloudflare:workers";
import {
  ChatMessageSchema,
  ClientEventSchema,
  UploadFileSchema,
  VideoSummarySchema,
  type ChatMessage,
  type Participant,
  type Playback,
  type RoomSnapshot,
  type VideoSummary,
} from "../../shared/contracts";
import { HttpError, errorResponse, readJson } from "../domain/errors";

interface Env {
  MEDIA: R2Bucket;
  REALTIME_SFU_APP_ID: string;
  REALTIME_SFU_APP_SECRET: string;
  MAX_ROOM_PARTICIPANTS: string;
  ROOM_TTL_SECONDS: string;
  RECONNECT_GRACE_SECONDS: string;
  UPLOAD_START_BUFFER_SECONDS: string;
}

interface Member extends Participant {
  sessionToken: string;
  canPublishAudio: boolean;
  publisherSessionId?: string;
  trackName?: string;
  published?: boolean;
  subscriptions: Record<string, string>;
  socketGeneration?: number;
}

interface RoomRecord {
  id: string;
  status: "active" | "dormant" | "expired";
  createdAt: number;
  expiresAt: number;
  hostParticipantId: string | null;
  participants: Member[];
  playback: Playback;
  video: StoredVideo | null;
  hostReconnectDeadline: number | null;
  uploadWaitWasPlaying: boolean;
}

interface SocketAttachment { participantId: string; generation: number }
interface UploadFile { name: string; duration: number; size?: number }
interface StoredVideo extends VideoSummary { manifest: UploadFile[]; uploadedNames: string[] }
const now = () => Date.now();

export class Room extends DurableObject<Env> {
  private queue: Promise<void> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS aggregate (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL)");
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS chat_messages (sequence INTEGER PRIMARY KEY AUTOINCREMENT, message_id TEXT NOT NULL UNIQUE, participant_id TEXT NOT NULL, created_at INTEGER NOT NULL, payload TEXT NOT NULL)");
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/initialize" && request.method === "POST") return await this.initialize(request);
      if (url.pathname === "/snapshot" && request.method === "GET") return Response.json(await this.snapshot());
      if (url.pathname === "/join" && request.method === "POST") return await this.join(request);
      if (url.pathname === "/session" && request.method === "GET") return await this.session(request);
      if (url.pathname === "/authorize" && request.method === "GET") return await this.authorize(request);
      if (url.pathname === "/authorize-playlist" && request.method === "GET") return await this.authorizePlaylist(request);
      if (url.pathname === "/chat" && request.method === "GET") return await this.chatHistory(request);
      if (url.pathname === "/authorize-host" && request.method === "GET") return await this.authorizeHost(request);
      if (url.pathname === "/video" && request.method === "PUT") return await this.setVideo(request);
      if (url.pathname === "/video/upload-urls" && request.method === "POST") return await this.getUploadFiles(request);
      if (url.pathname === "/authorize-media" && request.method === "GET") return await this.authorizeMedia(request);
      if (url.pathname === "/video/progress" && request.method === "POST") return await this.runSerial(() => this.updateUploadProgress(request));
      if (url.pathname === "/video/complete" && request.method === "POST") return await this.completeUpload(request);
      if (url.pathname === "/leave" && request.method === "POST") return await this.leave(request);
      if (url.pathname === "/socket") return await this.openSocket(request);
      return Response.json({ error: "Not found." }, { status: 404 });
    } catch (error) {
      return errorResponse(error);
    }
  }

  async webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    this.queue = this.queue.then(() => this.handleSocketMessage(socket, raw)).catch((error: unknown) => {
      console.error("Room event failed", error);
      this.send(socket, { type: "error", code: "ROOM_EVENT_FAILED", message: "That room action could not be completed." });
    });
    await this.queue;
  }

  async webSocketClose(socket: WebSocket): Promise<void> {
    try {
      const attachment = socket.deserializeAttachment() as SocketAttachment | null;
      if (!attachment) return;
      const room = await this.load();
      const participant = room.participants.find((member) => member.id === attachment.participantId);
      if (!participant || participant.socketGeneration !== attachment.generation) return;
      participant.status = "reconnecting";
      participant.disconnectedAt = now();
      const grace = Number(this.env.RECONNECT_GRACE_SECONDS || 120) * 1000;
      participant.reconnectDeadline = now() + grace;
      if (participant.id === room.hostParticipantId) room.hostReconnectDeadline = participant.reconnectDeadline;
      await this.save(room);
      await this.scheduleNextAlarm(room);
      this.broadcast({ type: "participant:updated", participant: this.publicParticipant(participant) });
    } catch (error) {
      console.error("Room disconnect handling failed", error);
    }
  }

  async webSocketError(socket: WebSocket): Promise<void> {
    await this.webSocketClose(socket);
  }

  async alarm(): Promise<void> {
    const room = await this.load();
    const timestamp = now();
    if (timestamp >= room.expiresAt) {
      room.status = "expired";
      room.participants = [];
      room.video = null;
      room.hostParticipantId = null;
      room.hostReconnectDeadline = null;
      await this.deleteRoomObjects(room.id);
      this.ctx.storage.sql.exec("DELETE FROM chat_messages");
      await this.save(room);
      for (const socket of this.ctx.getWebSockets()) {
        this.send(socket, { type: "error", code: "ROOM_EXPIRED", message: "This room has expired." });
        socket.close(1000, "room expired");
      }
      await this.ctx.storage.deleteAlarm();
      return;
    }

    let changed = false;
    for (const member of [...room.participants]) {
      if (member.reconnectDeadline && member.reconnectDeadline <= timestamp) {
        room.participants = room.participants.filter((candidate) => candidate.id !== member.id);
        if (member.id === room.hostParticipantId) {
          if (room.video && room.video.state !== "ready") {
            await this.deleteVideoObjects(room.id, room.video.id);
            room.video = null;
            room.playback = { ...room.playback, state: "paused", updatedAt: timestamp, version: room.playback.version + 1 };
          }
          this.promoteNextHost(room);
        }
        changed = true;
      }
    }
    if (changed) {
      await this.save(room);
      this.broadcast({ type: "room:updated", snapshot: this.toSnapshot(room) });
    }
    await this.scheduleNextAlarm(room);
  }

  private async initialize(request: Request): Promise<Response> {
    const body = await request.json() as { id?: string; name?: string };
    if (!body.id || !body.name) throw new HttpError(400, "INVALID_ROOM", "Room details are missing.");
    if (await this.loadOrNull()) throw new HttpError(409, "ROOM_EXISTS", "This room already exists.");
    const timestamp = now();
    const member = this.newMember(body.name, "host", timestamp);
    const room: RoomRecord = {
      id: body.id,
      status: "active",
      createdAt: timestamp,
      expiresAt: timestamp + Number(this.env.ROOM_TTL_SECONDS || 86400) * 1000,
      hostParticipantId: member.id,
      participants: [member],
      playback: { state: "idle", position: 0, updatedAt: timestamp, version: 0 },
      video: null,
      hostReconnectDeadline: null,
      uploadWaitWasPlaying: false,
    };
    await this.save(room);
    await this.scheduleNextAlarm(room);
    return Response.json({ participantId: member.id, sessionToken: member.sessionToken, snapshot: this.toSnapshot(room) }, { status: 201 });
  }

  private async join(request: Request): Promise<Response> {
    const body = await request.json() as { name?: string };
    const room = await this.loadActive();
    const cap = Number(this.env.MAX_ROOM_PARTICIPANTS || 12);
    const current = room.participants;
    if (current.length >= cap) throw new HttpError(409, "ROOM_FULL", "This room is full.");
    const timestamp = now();
    const name = this.uniqueName(room, body.name ?? "");
    const role = room.hostParticipantId ? "viewer" : "host";
    const member = this.newMember(name, role, timestamp);
    room.participants.push(member);
    if (role === "host") room.hostParticipantId = member.id;
    room.status = "active";
    await this.save(room);
    await this.scheduleNextAlarm(room);
    this.broadcast({ type: "participant:joined", participant: this.publicParticipant(member) });
    this.broadcast({ type: "host:changed", participantId: room.hostParticipantId });
    return Response.json({ participantId: member.id, sessionToken: member.sessionToken, snapshot: this.toSnapshot(room) }, { status: 201 });
  }

  private async session(request: Request): Promise<Response> {
    const room = await this.loadActive();
    const member = this.memberFromCookie(room, request.headers.get("cookie"));
    if (!member) throw new HttpError(401, "SESSION_REQUIRED", "Join this room to continue.");
    member.status = member.canPublishAudio ? "active" : "listener";
    member.reconnectDeadline = undefined;
    member.disconnectedAt = undefined;
    if (member.id === room.hostParticipantId) room.hostReconnectDeadline = null;
    await this.save(room);
    await this.scheduleNextAlarm(room);
    return Response.json({ participantId: member.id, snapshot: this.toSnapshot(room) });
  }

  private async authorize(request: Request): Promise<Response> {
    const room = await this.loadActive();
    const member = this.memberFromCookie(room, request.headers.get("cookie"));
    if (!member) throw new HttpError(401, "SESSION_REQUIRED", "Join this room to continue.");
    return Response.json({ participantId: member.id });
  }

  private async authorizePlaylist(request: Request): Promise<Response> {
    const room = await this.loadActive();
    const member = this.memberFromCookie(room, request.headers.get("cookie"));
    if (!member) throw new HttpError(401, "SESSION_REQUIRED", "Join this room to watch the video.");
    const videoId = new URL(request.url).searchParams.get("videoId");
    if (!room.video || room.video.id !== videoId) throw new HttpError(404, "VIDEO_NOT_FOUND", "This video is no longer available.");
    return Response.json({ videoId });
  }

  private async chatHistory(request: Request): Promise<Response> {
    const room = await this.loadActive();
    const member = this.memberFromCookie(room, request.headers.get("cookie"));
    if (!member) throw new HttpError(401, "SESSION_REQUIRED", "Join this room to read chat.");
    const url = new URL(request.url);
    const cursorText = url.searchParams.get("cursor") ?? "0";
    const cursor = Number(cursorText);
    if (!Number.isSafeInteger(cursor) || cursor < 0) throw new HttpError(400, "INVALID_CURSOR", "Chat history cursor is invalid.");
    const limit = 100;
    const messages = this.ctx.storage.sql.exec<{ payload: string }>("SELECT payload FROM chat_messages ORDER BY sequence LIMIT ? OFFSET ?", limit + 1, cursor).toArray();
    const hasMore = messages.length > limit;
    const page = messages.slice(0, limit).map((row) => JSON.parse(row.payload) as ChatMessage);
    return Response.json({ messages: page, nextCursor: hasMore ? String(cursor + limit) : null });
  }

  private async authorizeHost(request: Request): Promise<Response> {
    const room = await this.loadActive();
    const member = this.memberFromCookie(room, request.headers.get("cookie"));
    if (!member) throw new HttpError(401, "SESSION_REQUIRED", "Join this room to continue.");
    if (member.id !== room.hostParticipantId) throw new HttpError(403, "HOST_REQUIRED", "Only the host can do that.");
    return Response.json({ participantId: member.id });
  }

  private async setVideo(request: Request): Promise<Response> {
    const room = await this.loadActive();
    const member = this.memberFromCookie(room, request.headers.get("cookie"));
    if (!member || member.id !== room.hostParticipantId) throw new HttpError(403, "HOST_REQUIRED", "Only the host can load a video.");
    const body = await request.json() as VideoSummary & { manifest?: unknown };
    const summary = VideoSummarySchema.safeParse(body);
    if (!summary.success) throw new HttpError(400, "INVALID_VIDEO", "Video details are invalid.");
    const parsed = UploadFileSchema.array().safeParse(body.manifest);
    if (!parsed.success || parsed.data.length < 2) throw new HttpError(400, "INVALID_VIDEO_MANIFEST", "Video segment manifest is invalid.");
    if (room.video) await this.deleteVideoObjects(room.id, room.video.id);
    const video: StoredVideo = { ...body, manifest: parsed.data, uploadedNames: [] };
    room.video = video;
    room.playback = { state: "paused", position: 0, updatedAt: now(), version: room.playback.version + 1 };
    await this.save(room);
    this.broadcast({ type: "room:updated", snapshot: this.toSnapshot(room) });
    return Response.json({ ok: true });
  }

  private async getUploadFiles(request: Request): Promise<Response> {
    const room = await this.loadActive();
    const member = this.memberFromCookie(room, request.headers.get("cookie"));
    if (!member || member.id !== room.hostParticipantId) throw new HttpError(403, "HOST_REQUIRED", "Only the host can request upload URLs.");
    const body = await request.json() as { videoId?: string; names?: unknown };
    if (!Array.isArray(body.names) || body.names.length < 1 || body.names.length > 100) throw new HttpError(400, "INVALID_UPLOAD_BATCH", "Request between 1 and 100 objects at a time.");
    const video = room.video;
    if (!video) throw new HttpError(404, "VIDEO_NOT_FOUND", "Video was not found.");
    if (body.videoId !== video.id) throw new HttpError(404, "VIDEO_NOT_FOUND", "Video was not found.");
    const files = body.names.map((name) => video.manifest.find((file) => file.name === name));
    if (files.some((file) => !file)) throw new HttpError(400, "OBJECT_NOT_IN_MANIFEST", "Upload object was not part of this video's manifest.");
    return Response.json({ files });
  }

  private async authorizeMedia(request: Request): Promise<Response> {
    const room = await this.loadActive();
    const member = this.memberFromCookie(room, request.headers.get("cookie"));
    if (!member) throw new HttpError(401, "SESSION_REQUIRED", "Join this room to watch the video.");
    const name = new URL(request.url).searchParams.get("name") ?? "";
    const video = room.video;
    const videoId = new URL(request.url).searchParams.get("videoId");
    if (!video || video.id !== videoId || !video.manifest.some((file) => file.name === name) || !video.uploadedNames.includes(name)) {
      throw new HttpError(404, "MEDIA_NOT_FOUND", "Media object was not found.");
    }
    return Response.json({ videoId: video.id, name });
  }

  private async updateUploadProgress(request: Request): Promise<Response> {
    const room = await this.loadActive();
    const member = this.memberFromCookie(room, request.headers.get("cookie"));
    if (!member || member.id !== room.hostParticipantId) throw new HttpError(403, "HOST_REQUIRED", "Only the host can update uploads.");
    const body = await request.json() as { videoId?: string; name?: string };
    if (!room.video || room.video.id !== body.videoId || !body.name) throw new HttpError(400, "INVALID_UPLOAD_PROGRESS", "Upload progress is invalid.");
    const segment = room.video.manifest.find((file) => file.name === body.name);
    if (!segment) throw new HttpError(400, "OBJECT_NOT_IN_MANIFEST", "Upload object was not part of this video.");
    const key = `rooms/${room.id}/videos/${room.video.id}/${segment.name}`;
    const object = await this.env.MEDIA.head(key);
    if (!object) throw new HttpError(409, "OBJECT_NOT_UPLOADED", "R2 has not confirmed this media object yet.", true);
    if (segment.size !== undefined && object.size !== segment.size) throw new HttpError(400, "OBJECT_SIZE_MISMATCH", "Uploaded media size did not match the manifest.");
    if (!room.video.uploadedNames.includes(segment.name)) room.video.uploadedNames.push(segment.name);
    const uploaded = new Set(room.video.uploadedNames);
    let uploadedThrough = 0;
    for (const item of room.video.manifest.filter((file) => file.name.startsWith("seg_")).sort((a, b) => this.segmentIndex(a.name) - this.segmentIndex(b.name))) {
      if (!uploaded.has(item.name)) break;
      uploadedThrough += item.duration;
    }
    room.video.uploadedThrough = Math.max(room.video.uploadedThrough, uploadedThrough);
    room.video.state = "uploading";
    await this.writePlaylist(room, false);
    const startupBuffer = Number(this.env.UPLOAD_START_BUFFER_SECONDS || 120);
    if (room.playback.state === "paused" && room.video.uploadedThrough >= Math.min(startupBuffer, room.video.duration)) {
      room.playback = { state: "playing", position: 0, updatedAt: now(), version: room.playback.version + 1 };
      this.broadcast({ type: "playback:changed", playback: room.playback });
    }
    await this.save(room);
    this.broadcast({ type: "upload:progress", uploadedThrough: room.video.uploadedThrough });
    this.broadcast({ type: "room:updated", snapshot: this.toSnapshot(room) });
    return Response.json({ ok: true });
  }

  private async completeUpload(request: Request): Promise<Response> {
    const room = await this.loadActive();
    const member = this.memberFromCookie(room, request.headers.get("cookie"));
    if (!member || member.id !== room.hostParticipantId) throw new HttpError(403, "HOST_REQUIRED", "Only the host can complete uploads.");
    const body = await request.json() as { videoId?: string };
    if (!room.video || room.video.id !== body.videoId) throw new HttpError(404, "VIDEO_NOT_FOUND", "Video was not found.");
    if (room.video.manifest.some((file) => !room.video?.uploadedNames.includes(file.name))) throw new HttpError(409, "UPLOAD_INCOMPLETE", "Some media objects are still missing.", true);
    await this.writePlaylist(room, true);
    room.video.state = "ready";
    room.video.livePlaylistUrl = `/playlists/${room.id}/${room.video.id}/live.m3u8`;
    await this.save(room);
    this.broadcast({ type: "room:updated", snapshot: this.toSnapshot(room) });
    return Response.json({ ok: true });
  }

  private async leave(request: Request): Promise<Response> {
    const room = await this.loadActive();
    const member = this.memberFromCookie(room, request.headers.get("cookie"));
    if (!member) return Response.json({ ok: true });
    room.participants = room.participants.filter((candidate) => candidate.id !== member.id);
    if (member.id === room.hostParticipantId) {
      if (room.video && room.video.state !== "ready") {
        await this.deleteVideoObjects(room.id, room.video.id);
        room.video = null;
      }
      this.promoteNextHost(room);
    }
    if (room.participants.length === 0) room.status = "dormant";
    await this.save(room);
    this.broadcast({ type: "participant:left", participantId: member.id });
    this.broadcast({ type: "host:changed", participantId: room.hostParticipantId });
    this.broadcast({ type: "room:updated", snapshot: this.toSnapshot(room) });
    return Response.json({ ok: true });
  }

  private async openSocket(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") throw new HttpError(426, "WEBSOCKET_REQUIRED", "WebSocket upgrade required.");
    const room = await this.loadActive();
    const member = this.memberFromCookie(room, request.headers.get("cookie"));
    if (!member) throw new HttpError(401, "SESSION_REQUIRED", "Join this room first.");
    for (const existing of this.ctx.getWebSockets()) {
      const attachment = existing.deserializeAttachment() as SocketAttachment | null;
      if (attachment?.participantId === member.id) existing.close(4001, "session resumed elsewhere");
    }
    member.socketGeneration = (member.socketGeneration ?? 0) + 1;
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ participantId: member.id, generation: member.socketGeneration } satisfies SocketAttachment);
    member.status = member.canPublishAudio ? "active" : "listener";
    member.reconnectDeadline = undefined;
    member.disconnectedAt = undefined;
    if (member.id === room.hostParticipantId) room.hostReconnectDeadline = null;
    await this.save(room);
    await this.scheduleNextAlarm(room);
    this.send(server, { type: "room:snapshot", snapshot: this.toSnapshot(room) });
    this.send(server, { type: "chat:history", messages: this.latestChatMessages() });
    for (const person of room.participants) {
      if (person.id !== member.id && person.published) this.send(server, { type: "voice:signal", payload: { type: "subscribe-candidate", participant: this.publicParticipant(person) } });
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  private async handleSocketMessage(socket: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== "string") return this.send(socket, { type: "error", code: "INVALID_MESSAGE", message: "Only JSON text messages are supported." });
    let rawMessage: unknown;
    try { rawMessage = JSON.parse(raw); } catch { return this.send(socket, { type: "error", code: "INVALID_JSON", message: "Message must be valid JSON." }); }
    const parsed = ClientEventSchema.safeParse(rawMessage);
    if (!parsed.success) return this.send(socket, { type: "error", code: "INVALID_MESSAGE", message: "Message format is not supported." });
    const attachment = socket.deserializeAttachment() as SocketAttachment | null;
    if (!attachment) return;
    const room = await this.loadActive();
    const member = room.participants.find((person) => person.id === attachment.participantId);
    if (!member) return this.send(socket, { type: "error", code: "MEMBERSHIP_EXPIRED", message: "Rejoin this room to continue." });
    const message = parsed.data;

    if (message.type === "room:resume") {
      this.send(socket, { type: "room:snapshot", snapshot: this.toSnapshot(room) });
      return;
    }
    if (message.type === "participant:leave") {
      await this.removeMember(room, member);
      socket.close(1000, "participant left");
      return;
    }
    if (message.type === "voice:listener") {
      member.canPublishAudio = false;
      member.status = "listener";
      await this.save(room);
      this.broadcast({ type: "participant:updated", participant: this.publicParticipant(member) });
      return;
    }
    if (message.type === "participant:mute") {
      member.muted = message.muted;
      await this.save(room);
      this.broadcast({ type: "participant:updated", participant: this.publicParticipant(member) });
      return;
    }
    if (message.type === "chat:send") {
      const text = message.text.trim();
      if (!text || text.length > 1000) return this.send(socket, { type: "error", code: "CHAT_INVALID", message: "Messages must be 1–1000 characters." });
      const recent = this.ctx.storage.sql.exec<{ count: number }>("SELECT COUNT(*) AS count FROM chat_messages WHERE participant_id = ? AND created_at > ?", member.id, now() - 60_000).toArray()[0]?.count ?? 0;
      if (recent >= 15) return this.send(socket, { type: "error", code: "CHAT_RATE_LIMIT", message: "You are sending messages too quickly." });
      const chatMessage = ChatMessageSchema.parse({ id: crypto.randomUUID(), participantId: member.id, name: member.name, text, createdAt: now() });
      this.ctx.storage.sql.exec("INSERT INTO chat_messages (message_id, participant_id, created_at, payload) VALUES (?, ?, ?, ?)", chatMessage.id, member.id, chatMessage.createdAt, JSON.stringify(chatMessage));
      this.broadcast({ type: "chat:message", message: chatMessage });
      return;
    }
    if (message.type.startsWith("playback:")) {
      if (member.id !== room.hostParticipantId) return this.send(socket, { type: "error", code: "HOST_REQUIRED", message: "Only the host can control playback." });
      const position = "position" in message ? message.position : 0;
      if (room.video && position > room.video.uploadedThrough) return this.send(socket, { type: "error", code: "SEEK_NOT_UPLOADED", message: "You can seek only within the uploaded portion." });
      const state = message.type === "playback:play" ? "playing" : message.type === "playback:pause" ? "paused" : room.playback.state;
      room.playback = { state, position, updatedAt: now(), version: room.playback.version + 1 };
      await this.save(room);
      this.broadcast({ type: "playback:changed", playback: room.playback });
      return;
    }
    if (message.type === "voice:signal") {
      await this.handleVoiceSignal(room, member, socket, message.payload);
    }
  }

  private async handleVoiceSignal(room: RoomRecord, member: Member, socket: WebSocket, payload: Record<string, unknown>): Promise<void> {
    const type = payload.type;
    if (!this.env.REALTIME_SFU_APP_ID || !this.env.REALTIME_SFU_APP_SECRET) {
      return this.send(socket, { type: "error", code: "VOICE_NOT_CONFIGURED", message: "Voice calling is not configured yet." });
    }
    if (type === "join") {
      const created = await this.sfu("/sessions/new", { method: "POST" });
      member.publisherSessionId = created.sessionId as string;
      member.trackName = `microphone-${member.id}`;
      member.published = false;
      await this.save(room);
      return this.send(socket, { type: "voice:signal", payload: { type: "joined", publisherSessionId: member.publisherSessionId } });
    }
    if (type === "publish-offer") {
      if (!member.publisherSessionId) throw new HttpError(409, "VOICE_SESSION_MISSING", "Voice session needs to be restarted.", true);
      const result = await this.sfu(`/sessions/${member.publisherSessionId}/tracks/new`, {
        method: "POST",
        body: { sessionDescription: payload.sessionDescription, tracks: [{ location: "local", mid: payload.mid, trackName: member.trackName }] },
      });
      const track = result.tracks?.[0];
      if (track?.errorCode) throw new HttpError(502, "VOICE_PUBLISH_FAILED", track.errorDescription ?? "Could not publish microphone.", true);
      member.published = true;
      await this.save(room);
      this.send(socket, { type: "voice:signal", payload: { type: "publish-answer", sessionDescription: result.sessionDescription } });
      this.broadcast({ type: "voice:signal", payload: { type: "participant-published", participantId: member.id } });
      return;
    }
    if (type === "subscribe") {
      const speakerId = String(payload.memberId ?? "");
      const speaker = room.participants.find((person) => person.id === speakerId && person.id !== member.id && person.published);
      if (!speaker?.publisherSessionId || !speaker.trackName) return;
      if (member.subscriptions[speaker.id]) return;
      const session = await this.sfu("/sessions/new", { method: "POST" });
      const response = await this.sfu(`/sessions/${session.sessionId}/tracks/new`, {
        method: "POST",
        body: { tracks: [{ location: "remote", sessionId: speaker.publisherSessionId, trackName: speaker.trackName }] },
      });
      if (response.tracks?.[0]?.errorCode) throw new HttpError(502, "VOICE_SUBSCRIBE_FAILED", "Could not subscribe to a participant's audio.", true);
      member.subscriptions[speaker.id] = session.sessionId as string;
      await this.save(room);
      this.send(socket, { type: "voice:signal", payload: { type: "subscribe-offer", memberId: speaker.id, sessionId: session.sessionId, sessionDescription: response.sessionDescription } });
      return;
    }
    if (type === "subscribe-answer") {
      const sessionId = String(payload.sessionId ?? "");
      if (!Object.values(member.subscriptions).includes(sessionId)) return;
      await this.sfu(`/sessions/${sessionId}/renegotiate`, { method: "PUT", body: { sessionDescription: payload.sessionDescription } });
      this.send(socket, { type: "voice:signal", payload: { type: "subscribe-ready", memberId: payload.memberId } });
    }
  }

  private async removeMember(room: RoomRecord, member: Member): Promise<void> {
    room.participants = room.participants.filter((person) => person.id !== member.id);
    if (member.id === room.hostParticipantId) {
      if (room.video && room.video.state !== "ready") {
        await this.deleteVideoObjects(room.id, room.video.id);
        room.video = null;
      }
      this.promoteNextHost(room);
    }
    if (!room.participants.length) room.status = "dormant";
    await this.save(room);
    this.broadcast({ type: "participant:left", participantId: member.id });
    this.broadcast({ type: "host:changed", participantId: room.hostParticipantId });
    this.broadcast({ type: "room:updated", snapshot: this.toSnapshot(room) });
  }

  private async snapshot(): Promise<RoomSnapshot> {
    const room = await this.loadOrNull();
    if (!room) throw new HttpError(404, "ROOM_NOT_FOUND", "This room could not be found.");
    if (now() >= room.expiresAt) return { ...this.toSnapshot(room), status: "expired", participants: [] };
    return this.toSnapshot(room);
  }

  private async loadActive(): Promise<RoomRecord> {
    const room = await this.loadOrNull();
    if (!room) throw new HttpError(404, "ROOM_NOT_FOUND", "This room could not be found.");
    if (now() >= room.expiresAt || room.status === "expired") throw new HttpError(410, "ROOM_EXPIRED", "This room has expired.");
    return room;
  }

  private async loadOrNull(): Promise<RoomRecord | null> {
    const rows = this.ctx.storage.sql.exec<{ payload: string }>("SELECT payload FROM aggregate WHERE id = 1").toArray();
    if (!rows[0]) return null;
    try { return JSON.parse(rows[0].payload) as RoomRecord; } catch (error) {
      console.error("Room aggregate could not be decoded", error);
      throw new HttpError(500, "ROOM_STATE_CORRUPT", "Room state could not be loaded.");
    }
  }

  private async load(): Promise<RoomRecord> {
    const room = await this.loadOrNull();
    if (!room) throw new HttpError(404, "ROOM_NOT_FOUND", "This room could not be found.");
    return room;
  }

  private async save(room: RoomRecord): Promise<void> {
    this.ctx.storage.sql.exec("INSERT INTO aggregate (id, payload) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload", JSON.stringify(room));
  }

  private newMember(name: string, role: "host" | "viewer", joinedAt: number): Member {
    return {
      id: crypto.randomUUID(),
      name,
      role,
      status: "active",
      muted: false,
      joinedAt,
      canPublishAudio: true,
      sessionToken: this.randomToken(),
      subscriptions: {},
    };
  }

  private uniqueName(room: RoomRecord, proposed: string): string {
    const base = proposed.trim().slice(0, 32);
    if (!base) throw new HttpError(400, "NAME_REQUIRED", "Enter a display name.");
    const names = new Set(room.participants.map((member) => member.name.toLocaleLowerCase()));
    if (!names.has(base.toLocaleLowerCase())) return base;
    let suffix = 2;
    while (names.has(`${base} ${suffix}`.toLocaleLowerCase())) suffix += 1;
    return `${base} ${suffix}`.slice(0, 32);
  }

  private memberFromCookie(room: RoomRecord, cookieHeader: string | null): Member | null {
    const cookieName = `room_${room.id}`;
    const match = (cookieHeader ?? "").match(new RegExp(`(?:^|;\\s*)${cookieName}=([^;]+)`));
    if (!match) return null;
    const [participantId, ...tokenParts] = decodeURIComponent(match[1]).split(".");
    const token = tokenParts.join(".");
    return room.participants.find((member) => member.id === participantId && member.sessionToken === token) ?? null;
  }

  private toSnapshot(room: RoomRecord): RoomSnapshot {
    return {
      id: room.id,
      status: room.status,
      createdAt: room.createdAt,
      expiresAt: room.expiresAt,
      participantLimit: Number(this.env.MAX_ROOM_PARTICIPANTS || 12),
      participants: room.participants.map((member) => this.publicParticipant(member)),
      playback: room.playback,
      video: room.video ? this.publicVideo(room.video) : null,
      hostReconnectDeadline: room.hostReconnectDeadline,
    };
  }

  private publicVideo(video: StoredVideo): VideoSummary {
    const { manifest: _manifest, uploadedNames: _uploadedNames, ...visible } = video;
    return visible;
  }

  private latestChatMessages(): ChatMessage[] {
    const rows = this.ctx.storage.sql.exec<{ payload: string }>("SELECT payload FROM chat_messages ORDER BY sequence DESC LIMIT 100").toArray();
    return rows.reverse().map((row) => JSON.parse(row.payload) as ChatMessage);
  }

  private async writePlaylist(room: RoomRecord, complete: boolean): Promise<void> {
    const video = room.video;
    if (!video || !video.uploadedNames.includes("init.mp4")) return;
    const uploaded = new Set(video.uploadedNames);
    const entries = video.manifest.filter((file) => file.name.startsWith("seg_")).sort((a, b) => this.segmentIndex(a.name) - this.segmentIndex(b.name));
    const lines = [
      "#EXTM3U",
      "#EXT-X-VERSION:7",
      `#EXT-X-TARGETDURATION:${Math.max(1, ...entries.map((entry) => Math.ceil(entry.duration)))}`,
      "#EXT-X-MEDIA-SEQUENCE:0",
      `#EXT-X-PLAYLIST-TYPE:${complete ? "VOD" : "EVENT"}`,
      `#EXT-X-MAP:URI=\"/media/${room.id}/${video.id}/init.mp4\"`,
    ];
    for (const entry of entries) {
      if (!uploaded.has(entry.name)) break;
      lines.push(`#EXTINF:${entry.duration.toFixed(6)},`, `/media/${room.id}/${video.id}/${entry.name}`);
    }
    if (complete) lines.push("#EXT-X-ENDLIST");
    const body = lines.join("\n") + "\n";
    const prefix = `rooms/${room.id}/videos/${video.id}/`;
    const options = { httpMetadata: { contentType: "application/vnd.apple.mpegurl", cacheControl: "private, no-store, must-revalidate" } };
    await this.env.MEDIA.put(`${prefix}live.m3u8`, body, options);
    if (complete) await this.env.MEDIA.put(`${prefix}playlist.m3u8`, body, options);
  }

  private segmentIndex(name: string): number {
    const match = name.match(/^seg_(\d+)\.m4s$/);
    return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
  }

  private runSerial<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  private publicParticipant(member: Member): Participant {
    const { sessionToken: _secret, publisherSessionId: _publisher, trackName: _trackName, subscriptions: _subscriptions, ...visible } = member;
    return visible;
  }

  private promoteNextHost(room: RoomRecord): void {
    const next = room.participants.sort((a, b) => a.joinedAt - b.joinedAt)[0];
    room.hostParticipantId = next?.id ?? null;
    room.hostReconnectDeadline = null;
    for (const member of room.participants) member.role = member.id === next?.id ? "host" : "viewer";
  }

  private async scheduleNextAlarm(room: RoomRecord): Promise<void> {
    const deadlines = [room.expiresAt, ...room.participants.map((member) => member.reconnectDeadline).filter((deadline): deadline is number => typeof deadline === "number")];
    if (deadlines.length) await this.ctx.storage.setAlarm(Math.min(...deadlines));
  }

  private async deleteVideoObjects(roomId: string, videoId: string): Promise<void> {
    const prefix = `rooms/${roomId}/videos/${videoId}/`;
    let cursor: string | undefined;
    do {
      const listing = await this.env.MEDIA.list({ prefix, cursor, limit: 1000 });
      if (listing.objects.length) await this.env.MEDIA.delete(listing.objects.map((object) => object.key));
      cursor = listing.truncated ? listing.cursor : undefined;
    } while (cursor);
  }

  private async deleteRoomObjects(roomId: string): Promise<void> {
    const prefix = `rooms/${roomId}/`;
    let cursor: string | undefined;
    do {
      const listing = await this.env.MEDIA.list({ prefix, cursor, limit: 1000 });
      if (listing.objects.length) await this.env.MEDIA.delete(listing.objects.map((object) => object.key));
      cursor = listing.truncated ? listing.cursor : undefined;
    } while (cursor);
  }

  private randomToken(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  }

  private send(socket: WebSocket, value: unknown): void {
    try { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value)); } catch { /* socket closed */ }
  }

  private broadcast(value: unknown, except?: WebSocket): void {
    const encoded = JSON.stringify(value);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket !== except && socket.readyState === WebSocket.OPEN) {
        try { socket.send(encoded); } catch { /* socket closed */ }
      }
    }
  }

  private async sfu(path: string, options: { method: string; body?: unknown }): Promise<Record<string, unknown> & { tracks?: Array<Record<string, unknown>> }> {
    const response = await fetch(`https://rtc.live.cloudflare.com/v1/apps/${encodeURIComponent(this.env.REALTIME_SFU_APP_ID)}${path}`, {
      method: options.method,
      headers: { Authorization: `Bearer ${this.env.REALTIME_SFU_APP_SECRET}`, "Content-Type": "application/json" },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const result = await response.json() as Record<string, unknown> & { tracks?: Array<Record<string, unknown>> };
    if (!response.ok) throw new HttpError(502, "REALTIME_REQUEST_FAILED", "Cloudflare Realtime could not complete the voice request.", true);
    return result;
  }
}
