import { beforeEach, describe, expect, it, vi } from "vitest";
import { Room } from "./index";
import CustomError from "../../utility-types/error";
import { MemorySqlFake } from "../../testing/memory-sql-fake";
import type { Env } from "../../types";

const roomId = "11111111-1111-4111-8111-111111111111";

function createRoom(maxParticipants = 12) {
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
  } as unknown as Env;
  return { room: new Room(context, env), context };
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

  it("restores a participant that departed within the refresh window", async () => {
    const { room } = createRoom();
    const host = await room.createRoom(roomId, "Host", 100);
    const viewer = await room.join("Viewer", 200);

    await room.leave(host.token, 300);
    expect(room.getStatus(350).participantCount).toBe(1);

    const restored = await room.restore(host.token, 350);
    expect(restored.selfParticipantId).toBe(host.snapshot.selfParticipantId);
    expect(restored.participants).toHaveLength(2);
    expect(restored.hostParticipantId).toBe(viewer.snapshot.selfParticipantId);
    expect(
      restored.participants.find(
        (participant) => participant.id === restored.selfParticipantId,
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
