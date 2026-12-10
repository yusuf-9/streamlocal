import { DurableObject } from "cloudflare:workers";

interface Env {
  ASSETS: Fetcher;
  ROOMS: DurableObjectNamespace<VoiceRoom>;
  REALTIME_SFU_APP_ID: string;
  REALTIME_SFU_APP_SECRET: string;
  REALTIME_TURN_KEY_ID: string;
  REALTIME_TURN_KEY_SECRET: string;
}

type Member = {
  id: string;
  name: string;
  publisherSessionId: string;
  trackName: string;
  published: boolean;
  muted: boolean;
  subscriptions: Record<string, string>;
};

type Signal = Record<string, unknown> & { type?: string };

const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
const MAX_PARTICIPANTS = 8;

function validRoomId(value: string | undefined): value is string {
  return !!value && /^[a-f0-9-]{36}$/i.test(value);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") return json({ ok: true, service: "voice-conference-prototype" });

    if (url.pathname === "/api/rooms" && request.method === "POST") {
      const roomId = crypto.randomUUID();
      await env.ROOMS.getByName(roomId).initialize(roomId);
      return json({ roomId, roomUrl: `/?room=${roomId}` }, 201);
    }

    if (url.pathname === "/api/turn-credentials" && request.method === "GET") {
      if (!env.REALTIME_TURN_KEY_ID || !env.REALTIME_TURN_KEY_SECRET) {
        return json({ error: "Cloudflare TURN credentials are not configured. See the setup guide." }, 503);
      }
      const response = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.REALTIME_TURN_KEY_ID)}/credentials/generate-ice-servers`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.REALTIME_TURN_KEY_SECRET}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ ttl: 3600 }),
        },
      );
      const body = await response.text();
      return new Response(body, {
        status: response.status,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      });
    }

    const roomMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)(\/socket)?$/);
    if (roomMatch) {
      const roomId = roomMatch[1];
      if (!validRoomId(roomId)) return json({ error: "Invalid room ID." }, 400);
      const stub = env.ROOMS.getByName(roomId);
      if (roomMatch[2] === "/socket") return stub.fetch(request);
      if (request.method === "GET") return json(await stub.getSnapshot());
    }

    if (url.pathname.startsWith("/api/")) return json({ error: "Not found." }, 404);
    return env.ASSETS.fetch(request);
  },
};

export class VoiceRoom extends DurableObject<Env> {
  private queue: Promise<void> = Promise.resolve();
  private roomId = "";

  async initialize(roomId: string) {
    this.roomId = roomId;
    await this.ctx.storage.put("roomId", roomId);
    return { ok: true };
  }

  async getSnapshot() {
    const members = await this.members();
    return { roomId: this.roomId || (await this.ctx.storage.get<string>("roomId")) || "", participants: members.map(this.publicMember) };
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return json({ error: "WebSocket upgrade required." }, 426);
    }
    const roomId = await this.ctx.storage.get<string>("roomId");
    if (!roomId) return json({ error: "Room not found. Create a room first." }, 404);
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ memberId: null });
    this.roomId = roomId;
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    this.queue = this.queue.then(() => this.handleMessage(ws, raw)).catch((error) => {
      console.error("Room signaling failed", error);
      this.send(ws, { type: "error", message: error instanceof Error ? error.message : "Signaling failed." });
    });
  }

  webSocketClose(ws: WebSocket) {
    this.queue = this.queue.then(() => this.removeSocket(ws)).catch((error) => console.error("Room cleanup failed", error));
  }

  webSocketError(ws: WebSocket) {
    this.queue = this.queue.then(() => this.removeSocket(ws)).catch((error) => console.error("Room cleanup failed", error));
  }

  private async handleMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== "string") return this.send(ws, { type: "error", message: "Only text signaling messages are supported." });
    let message: Signal;
    try { message = JSON.parse(raw) as Signal; } catch { return this.send(ws, { type: "error", message: "Invalid JSON message." }); }
    const attachment = ws.deserializeAttachment() as { memberId?: string | null } | null;

    if (message.type === "join") {
      if (attachment?.memberId) return this.send(ws, { type: "error", message: "This connection has already joined." });
      if (!this.env.REALTIME_SFU_APP_ID || !this.env.REALTIME_SFU_APP_SECRET) {
        return this.send(ws, { type: "error", message: "Configure the Realtime SFU app values in .dev.vars." });
      }
      const name = typeof message.name === "string" ? message.name.trim().slice(0, 32) : "";
      if (!name) return this.send(ws, { type: "error", message: "Enter a display name." });
      const currentMembers = await this.members();
      if (currentMembers.length >= MAX_PARTICIPANTS) return this.send(ws, { type: "error", message: `This prototype room is limited to ${MAX_PARTICIPANTS} participants.` });
      const created = await this.sfu("/sessions/new", { method: "POST" });
      const member: Member = {
        id: crypto.randomUUID(), name, publisherSessionId: created.sessionId,
        trackName: `microphone-${crypto.randomUUID()}`, published: false, muted: false, subscriptions: {},
      };
      ws.serializeAttachment({ memberId: member.id });
      const members = await this.members();
      members.push(member);
      await this.saveMembers(members);
      this.send(ws, { type: "joined", memberId: member.id, publisherSessionId: member.publisherSessionId, roomId: this.roomId });
      this.send(ws, { type: "room-state", participants: members.map(this.publicMember) });
      this.broadcast({ type: "participant-joined", participant: this.publicMember(member) }, ws);
      return;
    }

    if (!attachment?.memberId) return this.send(ws, { type: "error", message: "Join the room before signaling." });
    const members = await this.members();
    const member = members.find((entry) => entry.id === attachment.memberId);
    if (!member) return this.send(ws, { type: "error", message: "Room membership has expired. Rejoin the room." });

    if (message.type === "publish-offer") {
      const sessionDescription = message.sessionDescription;
      const mid = String(message.mid ?? "");
      if (!sessionDescription || !mid) return this.send(ws, { type: "error", message: "Missing microphone offer details." });
      const result = await this.sfu(`/sessions/${member.publisherSessionId}/tracks/new`, {
        method: "POST", body: { sessionDescription, tracks: [{ location: "local", mid, trackName: member.trackName }] },
      });
      const trackResult = result.tracks?.[0];
      if (trackResult?.errorCode) throw new Error(trackResult.errorDescription || trackResult.errorCode);
      member.published = true;
      await this.saveMembers(members);
      this.send(ws, { type: "publish-answer", sessionDescription: result.sessionDescription });
      this.broadcast({ type: "participant-published", participant: this.publicMember(member) });
      return;
    }

    if (message.type === "subscribe") {
      const speaker = members.find((entry) => entry.id === message.memberId && entry.id !== member.id);
      if (!speaker) return this.send(ws, { type: "error", message: "That participant is no longer in the room." });
      if (member.subscriptions[speaker.id]) return;
      const created = await this.sfu("/sessions/new", { method: "POST" });
      const response = await this.sfu(`/sessions/${created.sessionId}/tracks/new`, {
        method: "POST", body: { tracks: [{ location: "remote", sessionId: speaker.publisherSessionId, trackName: speaker.trackName }] },
      });
      const trackResult = response.tracks?.[0];
      if (trackResult?.errorCode) throw new Error(trackResult.errorDescription || trackResult.errorCode);
      member.subscriptions[speaker.id] = created.sessionId;
      await this.saveMembers(members);
      this.send(ws, {
        type: "subscribe-offer", memberId: speaker.id, sessionId: created.sessionId,
        sessionDescription: response.sessionDescription,
      });
      return;
    }

    if (message.type === "subscribe-answer") {
      const sessionId = String(message.sessionId ?? "");
      if (!Object.values(member.subscriptions).includes(sessionId)) return this.send(ws, { type: "error", message: "Unknown subscription session." });
      await this.sfu(`/sessions/${sessionId}/renegotiate`, { method: "PUT", body: { sessionDescription: message.sessionDescription } });
      this.send(ws, { type: "subscribe-ready", memberId: message.memberId });
      return;
    }

    if (message.type === "mute") {
      member.muted = message.muted === true;
      await this.saveMembers(members);
      this.broadcast({ type: "participant-muted", memberId: member.id, muted: member.muted });
      return;
    }

    if (message.type === "leave") return this.removeSocket(ws);
    this.send(ws, { type: "error", message: `Unknown signaling message: ${String(message.type ?? "")}` });
  }

  private async removeSocket(ws: WebSocket) {
    const attachment = ws.deserializeAttachment() as { memberId?: string | null } | null;
    if (!attachment?.memberId) return;
    const members = await this.members();
    const remaining = members.filter((member) => member.id !== attachment.memberId);
    if (remaining.length === members.length) return;
    await this.saveMembers(remaining);
    this.broadcast({ type: "participant-left", memberId: attachment.memberId });
  }

  private async members(): Promise<Member[]> {
    return (await this.ctx.storage.get<Member[]>("members")) ?? [];
  }

  private async saveMembers(members: Member[]) {
    await this.ctx.storage.put("members", members);
  }

  private publicMember(member: Member) {
    return {
      id: member.id, name: member.name, publisherSessionId: member.publisherSessionId,
      trackName: member.trackName, published: member.published, muted: member.muted,
    };
  }

  private send(ws: WebSocket, value: unknown) {
    try { ws.send(JSON.stringify(value)); } catch { /* connection is already closed */ }
  }

  private broadcast(value: unknown, except?: WebSocket) {
    const encoded = JSON.stringify(value);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket !== except && socket.readyState === WebSocket.OPEN) {
        try { socket.send(encoded); } catch { /* disconnected socket */ }
      }
    }
  }

  private async sfu(path: string, options: { method: string; body?: unknown }) {
    const response = await fetch(`https://rtc.live.cloudflare.com/v1/apps/${encodeURIComponent(this.env.REALTIME_SFU_APP_ID)}${path}`, {
      method: options.method,
      headers: {
        Authorization: `Bearer ${this.env.REALTIME_SFU_APP_SECRET}`,
        "Content-Type": "application/json",
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const payload = await response.json() as Record<string, any>;
    if (!response.ok) throw new Error(payload.errorDescription || payload.error || `Realtime SFU returned HTTP ${response.status}.`);
    return payload;
  }
}
