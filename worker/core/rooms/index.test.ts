import { beforeEach, describe, expect, it, vi } from "vitest";
import { Room } from "./index";
import CustomError from "../../utility-types/error";
import { MemorySqlFake } from "../../testing/memory-sql-fake";
import type { Env } from "../../types";

const roomId = "11111111-1111-4111-8111-111111111111";
const hostSession = "host-session-hash";
const viewerSession = "viewer-session-hash";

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
  } as unknown as Env;
  return { room: new Room(context, env), context };
}

describe("Room membership lifecycle", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("creates the host, assigns unique names, and returns the authoritative snapshot", async () => {
    const { room } = createRoom();
    const host = await room.createRoom(roomId, "Ada", hostSession, 100);
    const viewer = await room.join("Ada", viewerSession, 200, false);

    expect(host.participants[0]).toMatchObject({
      displayName: "Ada",
      role: "host",
    });
    expect(viewer.participants.map(({ displayName }) => displayName)).toEqual([
      "Ada",
      "Ada 2",
    ]);
    expect(viewer.participants[1]).toMatchObject({
      role: "viewer",
      microphoneAvailable: false,
    });
    expect(viewer.selfParticipantId).toBe(viewer.participants[1].id);
  });

  it("enforces capacity and reports expired rooms distinctly", async () => {
    const { room } = createRoom(2);
    await room.createRoom(roomId, "Host", hostSession, 100);
    await room.join("Viewer", viewerSession, 200);

    await expect(room.join("Late", "late-session", 300)).rejects.toMatchObject({
      code: "ROOM_FULL",
      statusCode: 409,
    });
    expect(room.getStatus(400).status).toBe("full");
    expect(room.getStatus(86_400_101).status).toBe("expired");
  });

  it("restores the same participant and transfers host role on explicit leave", async () => {
    const { room } = createRoom();
    const host = await room.createRoom(roomId, "Host", hostSession, 100);
    const viewer = await room.join("Viewer", viewerSession, 200);
    const restored = await room.restore(viewerSession, 300);

    expect(restored.selfParticipantId).toBe(viewer.selfParticipantId);
    await room.leave(hostSession);
    const afterLeave = await room.restore(viewerSession, 400);
    expect(afterLeave.hostParticipantId).toBe(viewer.selfParticipantId);
    expect(host.hostParticipantId).not.toBe(viewer.selfParticipantId);
  });

  it("rejects a session hash that does not belong to the room", async () => {
    const { room } = createRoom();
    await room.createRoom(roomId, "Host", hostSession, 100);

    await expect(room.restore("not-a-session", 200)).rejects.toBeInstanceOf(
      CustomError,
    );
  });
});
