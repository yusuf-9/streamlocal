import {
  CreateRoomResponseSchema,
  CurrentSessionResponseSchema,
  ChatHistoryResponseSchema,
  JoinRoomResponseSchema,
  RoomSnapshotSchema,
  ServerEventSchema,
  type ClientEvent,
  type ChatMessage,
  type RoomSnapshot,
  type ServerEvent,
} from "../../shared/contracts";
import { AppError } from "../domain/app-error";
import { useRoomStore } from "../store/room-store";
import { ApiClient } from "./api-client";
import { VoiceConferenceManager } from "./voice-conference-manager";

const api = new ApiClient();

/** Coordinates room use cases and owns the room socket/voice manager lifetimes. */
export class RoomManager {
  private socket: WebSocket | null = null;
  private voice: VoiceConferenceManager | null = null;
  private roomId: string | null = null;
  private reconnectAttempt = 0;
  private reconnectTimer = 0;
  private shouldReconnect = false;
  private pageHideHandler: (() => void) | null = null;
  private pendingVoiceSignals: Array<Record<string, unknown>> = [];

  async createRoom(name: string, turnstileToken?: string): Promise<string> {
    useRoomStore.getState().setBusy(true);
    useRoomStore.getState().setError(null);
    try {
      const result = await api.json("/api/rooms", CreateRoomResponseSchema, { name, turnstileToken });
      this.roomId = result.roomId;
      useRoomStore.getState().setParticipantId(result.participantId);
      useRoomStore.getState().setRoom(result.snapshot);
      await this.connectSocket();
      this.installPageHideHandler();
      return result.roomId;
    } finally {
      useRoomStore.getState().setBusy(false);
    }
  }

  async join(roomId: string, name: string, turnstileToken?: string): Promise<string> {
    useRoomStore.getState().setBusy(true);
    useRoomStore.getState().setError(null);
    try {
      const response = await api.json(`/api/rooms/${roomId}/join`, JoinRoomResponseSchema, { name, turnstileToken });
      this.roomId = roomId;
      useRoomStore.getState().setParticipantId(response.participantId);
      useRoomStore.getState().setRoom(response.snapshot);
      await this.connectSocket();
      await this.loadChatHistory(roomId);
      this.installPageHideHandler();
      return roomId;
    } finally {
      useRoomStore.getState().setBusy(false);
    }
  }

  async loadRoom(roomId: string): Promise<RoomSnapshot> {
    const response = await api.request(`/api/rooms/${roomId}`, RoomSnapshotSchema);
    this.roomId = roomId;
    useRoomStore.getState().setRoom(response);
    return response;
  }

  async resume(roomId: string): Promise<void> {
    const response = await api.request(`/api/rooms/${roomId}/session`, CurrentSessionResponseSchema);
    this.roomId = roomId;
    useRoomStore.getState().setParticipantId(response.participantId);
    useRoomStore.getState().setRoom(response.snapshot);
    await this.connectSocket();
    await this.loadChatHistory(roomId);
    this.installPageHideHandler();
  }

  sendChat(text: string): void {
    this.send({ type: "chat:send", text });
  }

  setMuted(muted: boolean): void {
    this.voice?.setMuted(muted);
    this.send({ type: "participant:mute", muted });
  }

  setRemoteVolume(participantId: string, volume: number): void {
    this.voice?.setParticipantVolume(participantId, volume);
  }

  sendPlayback(action: "play" | "pause" | "seek", position: number): void {
    this.send({ type: `playback:${action}`, position } as ClientEvent);
  }

  async leave(): Promise<void> {
    this.shouldReconnect = false;
    window.clearTimeout(this.reconnectTimer);
    this.removePageHideHandler();
    this.send({ type: "participant:leave" });
    this.socket?.close(1000, "participant left");
    this.socket = null;
    await this.voice?.close();
    this.voice = null;
    useRoomStore.getState().clear();
  }

  async connectAsListener(): Promise<{ canSpeak: boolean; error?: string }> {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) throw new AppError("Room connection is not ready.", "SOCKET_NOT_READY", true);
    this.voice = new VoiceConferenceManager((message) => this.send({ type: "voice:signal", payload: message }));
    for (const signal of this.pendingVoiceSignals.splice(0)) {
      void this.voice.handleSignal(signal).catch(() => undefined);
    }
    try {
      const result = await this.voice.join();
      if (!result.canSpeak) this.send({ type: "voice:listener" });
      useRoomStore.getState().setVoiceState(result.canSpeak ? "connected" : "listener");
      if (result.error) useRoomStore.getState().setError(result.error);
      return result;
    } catch (error) {
      useRoomStore.getState().setVoiceState("failed");
      throw error;
    }
  }

  private async connectSocket(): Promise<void> {
    if (!this.roomId) throw new AppError("Room information is missing.", "ROOM_MISSING");
    this.shouldReconnect = true;
    useRoomStore.getState().setConnection("connecting");
    const url = new URL(`/api/rooms/${this.roomId}/socket`, location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(url);
    this.socket = socket;

    // Install handlers before waiting for open: the Worker sends the initial
    // snapshot and existing-speaker signaling immediately after accepting.
    socket.addEventListener("message", (event) => this.handleSocketMessage(event));
    socket.addEventListener("close", () => {
      if (this.socket !== socket) return;
      this.socket = null;
      void this.voice?.close();
      this.voice = null;
      useRoomStore.getState().setVoiceState("idle");
      if (this.shouldReconnect) this.scheduleReconnect();
    });

    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new AppError("The room connection timed out.", "SOCKET_TIMEOUT", true)), 10000);
      socket.addEventListener("open", () => {
        window.clearTimeout(timeout);
        this.reconnectAttempt = 0;
        useRoomStore.getState().setConnection("connected");
        this.send({ type: "room:resume" });
        resolve();
      }, { once: true });
      socket.addEventListener("error", () => {
        window.clearTimeout(timeout);
        reject(new AppError("Could not connect to the room. Please retry.", "SOCKET_ERROR", true));
      }, { once: true });
    }).catch((error) => {
      socket.close();
      if (this.socket === socket) this.socket = null;
      useRoomStore.getState().setConnection("disconnected");
      throw error;
    });

    if (this.pendingVoiceSignals.length && this.voice) {
      for (const signal of this.pendingVoiceSignals.splice(0)) {
        void this.voice.handleSignal(signal).catch(() => undefined);
      }
    }
  }

  private handleSocketMessage(event: MessageEvent<string>): void {
    let data: unknown;
    try { data = JSON.parse(event.data); } catch {
      useRoomStore.getState().setError("The room sent an unreadable update.");
      return;
    }
    const parsed = ServerEventSchema.safeParse(data);
    if (!parsed.success) {
      useRoomStore.getState().setError("The room sent an unsupported update. Reconnect to continue.");
      return;
    }
    this.handleServerEvent(parsed.data);
  }

  private handleServerEvent(event: ServerEvent): void {
    const store = useRoomStore.getState();
    switch (event.type) {
      case "room:snapshot":
      case "room:updated":
        store.setRoom(event.snapshot);
        break;
      case "participant:joined":
      case "participant:updated": {
        const participants = store.room?.participants ?? [];
        store.setParticipants([...participants.filter((participant) => participant.id !== event.participant.id), event.participant]);
        break;
      }
      case "participant:left":
        store.setParticipants((store.room?.participants ?? []).filter((participant) => participant.id !== event.participantId));
        this.voice?.removeParticipant(event.participantId);
        break;
      case "host:changed":
        if (store.room) void this.loadRoom(store.room.id).catch((error: unknown) => store.setError(error instanceof Error ? error.message : "Could not refresh room state."));
        break;
      case "chat:message":
        store.addMessage(event.message);
        break;
      case "chat:history":
        store.mergeMessages(event.messages);
        break;
      case "playback:changed":
        store.setPlayback(event.playback);
        break;
      case "upload:progress":
        if (store.room?.video) store.setVideo({ ...store.room.video, uploadedThrough: event.uploadedThrough });
        break;
      case "voice:signal":
        if (!this.voice) this.pendingVoiceSignals.push(event.payload);
        else void this.voice.handleSignal(event.payload).catch((error: unknown) => store.setError(error instanceof Error ? error.message : "Voice connection failed."));
        break;
      case "error":
        store.setError(event.message);
        break;
    }
  }

  private send(message: ClientEvent): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      useRoomStore.getState().setError("You are reconnecting. This action will be available when the room connection returns.");
      return;
    }
    this.socket.send(JSON.stringify(message));
  }

  private async loadChatHistory(roomId: string): Promise<void> {
    const messages: ChatMessage[] = [];
    let cursor: string | null = null;
    do {
      const endpoint = new URL(`/api/rooms/${roomId}/chat`, location.origin);
      if (cursor) endpoint.searchParams.set("cursor", cursor);
      const page = await api.request(endpoint.pathname + endpoint.search, ChatHistoryResponseSchema);
      messages.push(...page.messages);
      cursor = page.nextCursor;
    } while (cursor);
    useRoomStore.getState().mergeMessages(messages);
  }

  private scheduleReconnect(): void {
    if (!this.roomId) return;
    useRoomStore.getState().setConnection("reconnecting");
    const wait = Math.min(1000 * 2 ** this.reconnectAttempt, 10000);
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      void this.connectSocket().then(async () => {
        await this.loadChatHistory(this.roomId!);
        await this.connectAsListener();
      }).catch(() => this.scheduleReconnect());
    }, wait);
  }

  private installPageHideHandler(): void {
    // Explicit Leave is reliable. Avoid pagehide beacons because browsers fire them on refresh too.
  }

  private removePageHideHandler(): void {
    if (this.pageHideHandler) window.removeEventListener("pagehide", this.pageHideHandler);
    this.pageHideHandler = null;
  }
}
