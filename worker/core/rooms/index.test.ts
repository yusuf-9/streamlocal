import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Room } from "./index";
import CustomError from "../../utility-types/error";
import { MemorySqlFake } from "../../testing/memory-sql-fake";
import type { Env } from "../../types";

afterEach(() => vi.unstubAllGlobals());

const roomId = "11111111-1111-4111-8111-111111111111";

function createRoom(
  maxParticipants = 12,
  clock: () => number = () => Date.now(),
) {
  const sql = new MemorySqlFake();
  const context = {
    storage: { sql, setAlarm: vi.fn(async () => undefined) },
    acceptWebSocket: vi.fn(),
    getWebSockets: vi.fn(() => []),
  } as unknown as DurableObjectState;
  const env = {
    APP_ENV: "development",
    MAX_PARTICIPANTS: String(maxParticipants),
    MAX_UPLOAD_BYTES: "2147483648",
    ROOM_TTL_SECONDS: "86400",
    RECONNECT_GRACE_SECONDS: "120",
    JWT_SECRET: "test-jwt-secret-that-is-long-enough-for-validation",
    TURNSTILE_SITE_KEY: "test-site-key",
    REALTIME_SFU_APP_ID: "app-id",
    REALTIME_SFU_APP_SECRET: "app-secret",
  } as unknown as Env;
  return { room: new Room(context, env, clock), context };
}

function attachedSocket(participantId: string) {
  return {
    deserializeAttachment: () => ({ participantId }),
    send: vi.fn(),
    close: vi.fn(),
  };
}

describe("Room membership lifecycle", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("creates the host, assigns unique names, and returns the authoritative snapshot", async () => {
    const { room } = createRoom();
    const host = await room.createRoom(roomId, "Ada", 100);
    const viewer = await room.join("Ada", 200, false);

    expect(host.snapshot.participants[0]).toMatchObject({
      displayName: "Ada",
      role: "host",
    });
    expect(
      viewer.snapshot.participants.map(({ displayName }) => displayName),
    ).toEqual(["Ada", "Ada 2"]);
    expect(viewer.snapshot.participants[1]).toMatchObject({
      role: "viewer",
      microphoneAvailable: false,
    });
    expect(viewer.snapshot.selfParticipantId).toBe(
      viewer.snapshot.participants[1].id,
    );
    expect(host.token).not.toBe(viewer.token);
  });

  it("enforces capacity and reports expired rooms distinctly", async () => {
    const { room } = createRoom(2);
    await room.createRoom(roomId, "Host", 100);
    await room.join("Viewer", 200);

    await expect(room.join("Late", 300)).rejects.toMatchObject({
      code: "ROOM_FULL",
      statusCode: 409,
    });
    expect(room.getStatus(400).status).toBe("full");
    expect(room.getStatus(86_400_101).status).toBe("expired");
    await expect(room.join("After", 86_400_101)).rejects.toMatchObject({
      code: "ROOM_EXPIRED",
      statusCode: 410,
    });
  });

  it("starts the host and a microphone joiner unmuted, and a listener without a live mic", async () => {
    const { room } = createRoom();
    const host = await room.createRoom(roomId, "Host", 100);
    expect(host.snapshot.participants[0]).toMatchObject({
      microphoneAvailable: null,
      microphoneMuted: false,
      audioSessionId: null,
    });

    const speaker = await room.join("Speaker", 200, true);
    expect(
      speaker.snapshot.participants.find(
        (participant) => participant.id === speaker.snapshot.selfParticipantId,
      ),
    ).toMatchObject({
      microphoneAvailable: true,
      microphoneMuted: false,
      audioSessionId: null,
    });

    const listener = await room.join("Listener", 300, false);
    expect(
      listener.snapshot.participants.find(
        (participant) => participant.id === listener.snapshot.selfParticipantId,
      ),
    ).toMatchObject({
      microphoneAvailable: false,
      microphoneMuted: true,
      audioSessionId: null,
    });
  });

  it("keeps a departed display name reserved until the refresh window ends", async () => {
    const { room } = createRoom();
    const host = await room.createRoom(roomId, "Sam", 100);
    await room.leave(host.token, 200);

    const next = await room.join("Sam", 300);
    expect(
      next.snapshot.participants.find(
        (participant) => participant.id === next.snapshot.selfParticipantId,
      )?.displayName,
    ).toBe("Sam 2");

    const restored = await room.restore(host.token, 400);
    expect(
      restored.participants
        .map((participant) => participant.displayName)
        .sort(),
    ).toEqual(["Sam", "Sam 2"]);
  });

  it("reports join and restore for a room that was never created as not found", async () => {
    const { room } = createRoom();

    await expect(room.join("Ada", 100)).rejects.toMatchObject({
      code: "ROOM_NOT_FOUND",
      statusCode: 404,
    });
    await expect(room.restore("not-a-token", 100)).rejects.toMatchObject({
      code: "ROOM_NOT_FOUND",
      statusCode: 404,
    });
  });

  it("restores the same participant from its token and transfers host role on explicit leave", async () => {
    const { room } = createRoom();
    const host = await room.createRoom(roomId, "Host", 100);
    const viewer = await room.join("Viewer", 200);
    const restored = await room.restore(viewer.token, 300);

    expect(restored.selfParticipantId).toBe(viewer.snapshot.selfParticipantId);
    await room.leave(host.token, 350);
    const afterLeave = await room.restore(viewer.token, 400);
    expect(afterLeave.hostParticipantId).toBe(
      viewer.snapshot.selfParticipantId,
    );
    expect(host.snapshot.hostParticipantId).not.toBe(
      viewer.snapshot.selfParticipantId,
    );
  });

  it("rejects a token that does not belong to the room", async () => {
    const { room } = createRoom();
    await room.createRoom(roomId, "Host", 100);

    await expect(room.restore("not-a-token", 200)).rejects.toBeInstanceOf(
      CustomError,
    );
  });

  it("restores a refreshed host as host and demotes the interim host", async () => {
    const { room } = createRoom();
    const host = await room.createRoom(roomId, "Host", 100);
    const viewer = await room.join("Viewer", 200);

    await room.leave(host.token, 300);
    expect(room.getStatus(350).participantCount).toBe(1);

    const restored = await room.restore(host.token, 350);
    expect(restored.selfParticipantId).toBe(host.snapshot.selfParticipantId);
    expect(restored.participants).toHaveLength(2);
    expect(restored.hostParticipantId).toBe(host.snapshot.selfParticipantId);
    expect(
      restored.participants.find(
        (participant) => participant.id === viewer.snapshot.selfParticipantId,
      )?.role,
    ).toBe("viewer");
    expect(
      restored.participants.find(
        (participant) => participant.id === host.snapshot.selfParticipantId,
      )?.role,
    ).toBe("host");
  });

  it("promotes a longer-present reconnecting viewer when only the host grace expires", async () => {
    let now = 1_000;
    const { room, context } = createRoom(12, () => now);
    const host = await room.createRoom(roomId, "Host", now);
    const early = await room.join("Early", 2_000);
    const late = await room.join("Late", 3_000);
    const hostSocket = attachedSocket(host.snapshot.selfParticipantId);
    const earlySocket = attachedSocket(early.snapshot.selfParticipantId);
    const lateSocket = attachedSocket(late.snapshot.selfParticipantId);
    context.getWebSockets = vi.fn(
      () => [hostSocket, earlySocket, lateSocket] as unknown as WebSocket[],
    );

    now = 10_000;
    await room.webSocketClose(hostSocket as unknown as WebSocket);
    now = 20_000;
    await room.webSocketClose(earlySocket as unknown as WebSocket);

    const beforeDeadline = await room.restore(late.token, now);
    expect(beforeDeadline.hostParticipantId).toBe(
      host.snapshot.selfParticipantId,
    );

    now = 10_000 + 120_000;
    await room.alarm();
    const afterDeadline = await room.restore(late.token, now);
    expect(afterDeadline.hostParticipantId).toBe(
      early.snapshot.selfParticipantId,
    );
    expect(
      afterDeadline.participants.find(
        (participant) => participant.id === late.snapshot.selfParticipantId,
      )?.role,
    ).toBe("viewer");
  });

  it("does not restore a participant after the refresh window", async () => {
    const { room } = createRoom();
    const host = await room.createRoom(roomId, "Host", 100);
    await room.join("Viewer", 200);

    await room.leave(host.token, 300);
    await expect(room.restore(host.token, 30_300)).rejects.toMatchObject({
      code: "SESSION_INVALID",
      statusCode: 401,
    });
  });

  it("treats a participant:leave socket message as a departure", async () => {
    const { room, context } = createRoom();
    const now = Date.now();
    const host = await room.createRoom(roomId, "Host", now);
    await room.join("Viewer", now);
    const socket = {
      deserializeAttachment: () => ({
        participantId: host.snapshot.selfParticipantId,
      }),
      send: vi.fn(),
      close: vi.fn(),
    };
    context.getWebSockets = vi.fn(() => [socket as unknown as WebSocket]);

    await room.webSocketMessage(
      socket as unknown as WebSocket,
      JSON.stringify({ version: 1, type: "participant:leave" }),
    );

    expect(room.getStatus(now).participantCount).toBe(1);
    const restored = await room.restore(host.token, now);
    expect(restored.selfParticipantId).toBe(host.snapshot.selfParticipantId);
  });

  it("rejects a token minted for a different room", async () => {
    const { room } = createRoom();
    const { room: otherRoom } = createRoom();
    await room.createRoom(roomId, "Host", 100);
    const otherRoomId = "22222222-2222-4222-8222-222222222222";
    const other = await otherRoom.createRoom(otherRoomId, "Other", 100);

    await expect(room.restore(other.token, 200)).rejects.toMatchObject({
      code: "SESSION_INVALID",
      statusCode: 401,
    });
  });
});

describe("Room audio signaling", () => {
  it("publishes an authenticated microphone and authorizes receiver negotiation", async () => {
    const { room } = createRoom();
    const host = await room.createRoom(roomId, "Host", 100);
    const viewer = await room.join("Viewer", 200);
    let sessionsCreated = 0;
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/sessions/new")) {
          sessionsCreated += 1;
          const sessionId = [
            "publisher-session",
            "receiver-session",
            "late-publisher-session",
          ][sessionsCreated - 1];
          return Response.json({ sessionId });
        }
        if (url.endsWith("/tracks/new")) {
          const body = JSON.parse(String(init?.body)) as {
            tracks: Array<{
              location: string;
              sessionId?: string;
              trackName: string;
              mid?: string;
            }>;
          };
          const isRemote = body.tracks[0]?.location === "remote";
          return Response.json({
            sessionDescription: {
              type: isRemote ? "offer" : "answer",
              sdp: "sfu-sdp",
            },
            tracks: body.tracks.map((track, index) => ({
              sessionId: track.sessionId ?? url.split("/").at(-3)!,
              trackName: track.trackName,
              mid: track.mid ?? String(index),
            })),
          });
        }
        if (url.endsWith("/renegotiate")) return Response.json({ ok: true });
        throw new Error(
          `Unexpected SFU request: ${url} ${String(init?.method)}`,
        );
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const publication = await room.publishAudio(
      host.token,
      { type: "offer", sdp: "publisher-offer" },
      "0",
      250,
    );
    expect(publication).toMatchObject({
      sessionId: "publisher-session",
      sessionDescription: { type: "answer" },
    });
    const snapshot = await room.restore(host.token, 260);
    expect(snapshot.participants[0]).toMatchObject({
      audioSessionId: "publisher-session",
      microphoneMuted: false,
    });
    await room.updateSpeaking(host.token, true, 265);
    expect(
      (await room.restore(host.token, 266)).participants[0].isSpeaking,
    ).toBe(true);
    await room.updateMicrophoneMute(host.token, true, 267);
    await room.updateSpeaking(host.token, true, 268);
    expect((await room.restore(host.token, 269)).participants[0]).toMatchObject(
      {
        microphoneMuted: true,
        isSpeaking: false,
      },
    );

    const subscription = await room.subscribeAudio(viewer.token, false, 270);
    expect(subscription).toMatchObject({
      sessionId: "receiver-session",
      sessionDescription: { type: "offer" },
    });
    const late = await room.join("Late", 300);
    await room.publishAudio(
      late.token,
      { type: "offer", sdp: "late-offer" },
      "0",
      305,
    );
    await expect(
      room.subscribeAudio(viewer.token, false, 306),
    ).rejects.toMatchObject({
      code: "AUDIO_NEGOTIATION_PENDING",
      statusCode: 409,
    });
    await room.answerAudioSubscription(
      viewer.token,
      "receiver-session",
      { type: "answer", sdp: "receiver-answer" },
      308,
    );
    const lateSubscription = await room.subscribeAudio(
      viewer.token,
      false,
      310,
    );
    expect(lateSubscription).toMatchObject({
      sessionId: "receiver-session",
      sessionDescription: { type: "offer" },
      tracks: [{ sessionId: "late-publisher-session" }],
    });
    await room.answerAudioSubscription(
      viewer.token,
      "receiver-session",
      { type: "answer", sdp: "late-receiver-answer" },
      320,
    );
    expect(sessionsCreated).toBe(3);
    await expect(
      room.answerAudioSubscription(
        host.token,
        "receiver-session",
        { type: "answer", sdp: "forbidden" },
        290,
      ),
    ).rejects.toMatchObject({ code: "AUDIO_SESSION_INVALID", statusCode: 403 });
  });

  it("reports an SFU outage as unavailable without leaking the response body", async () => {
    const { room } = createRoom();
    const host = await room.createRoom(roomId, "Host", 100);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("secret details", { status: 503 })),
    );

    const error = await room
      .publishAudio(host.token, { type: "offer", sdp: "offer" }, "0", 200)
      .then(
        () => {
          throw new Error("Expected the SFU outage to fail publish.");
        },
        (cause: unknown) => cause,
      );

    expect(error).toMatchObject({
      code: "SFU_UNAVAILABLE",
      statusCode: 502,
    });
    expect(error).toMatchObject({
      detail: expect.stringContaining("503"),
    });
    expect(String(error)).not.toContain("secret details");
    expect((error as { detail?: string }).detail).not.toContain(
      "secret details",
    );
  });

  it("keeps an explicit mute across republish, disconnect, and refresh", async () => {
    const { room, context } = createRoom();
    const host = await room.createRoom(roomId, "Host", 100);
    const speaker = await room.join("Speaker", 150, true);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/sessions/new")) {
          return Response.json({ sessionId: crypto.randomUUID() });
        }
        if (url.endsWith("/tracks/new")) {
          const body = JSON.parse(String(init?.body)) as {
            tracks: Array<{ trackName: string; mid?: string }>;
          };
          return Response.json({
            sessionDescription: { type: "answer", sdp: "sfu-sdp" },
            tracks: body.tracks.map((track, index) => ({
              trackName: track.trackName,
              mid: track.mid ?? String(index),
            })),
          });
        }
        throw new Error(`Unexpected SFU request: ${url}`);
      }),
    );

    await room.publishAudio(
      host.token,
      { type: "offer", sdp: "offer" },
      "0",
      200,
    );
    await room.updateMicrophoneMute(host.token, true, 210);
    await room.publishAudio(
      host.token,
      { type: "offer", sdp: "republish" },
      "0",
      220,
    );
    const afterRepublish = await room.restore(host.token, 230);
    expect(
      afterRepublish.participants.find(
        (participant) => participant.id === host.snapshot.selfParticipantId,
      )?.microphoneMuted,
    ).toBe(true);

    const speakerSocket = attachedSocket(speaker.snapshot.selfParticipantId);
    context.getWebSockets = vi.fn(
      () => [speakerSocket] as unknown as WebSocket[],
    );
    await room.webSocketClose(speakerSocket as unknown as WebSocket);
    const afterDisconnect = await room.restore(speaker.token, 400);
    expect(
      afterDisconnect.participants.find(
        (participant) => participant.id === speaker.snapshot.selfParticipantId,
      )?.microphoneMuted,
    ).toBe(false);

    await room.leave(speaker.token, 500);
    const afterRefresh = await room.restore(speaker.token, 550);
    expect(
      afterRefresh.participants.find(
        (participant) => participant.id === speaker.snapshot.selfParticipantId,
      )?.microphoneMuted,
    ).toBe(false);
  });
});
