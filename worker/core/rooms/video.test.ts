import { describe, expect, it, vi } from "vitest";
import { Room } from "./index";
import { MemorySqlFake } from "../../testing/memory-sql-fake";
import type { Env } from "../../types";
import { buildRemotePlaylist } from "../../../src/shared/media/playlist";
import { stableMediaPath } from "../../../src/shared/media/names";
import type { CreateVideoRequest } from "../../../src/shared/rest";

const roomId = "11111111-1111-4111-8111-111111111111";

class FakeBucket {
  readonly objects = new Map<string, string>();
  readonly deleted: string[] = [];

  public async put(key: string, body: string): Promise<void> {
    this.objects.set(key, String(body));
  }

  public async get(key: string) {
    const body = this.objects.get(key);
    if (body === undefined) return null;
    return {
      body,
      httpMetadata: { contentType: "application/vnd.apple.mpegurl" },
    };
  }

  public async head(key: string) {
    return this.objects.has(key) ? { key } : null;
  }

  public async delete(key: string): Promise<void> {
    this.deleted.push(key);
    this.objects.delete(key);
  }

  public async list(options: { prefix?: string }) {
    const objects = [...this.objects.keys()]
      .filter((key) => !options.prefix || key.startsWith(options.prefix))
      .map((key) => ({ key }));
    return { objects, truncated: false };
  }
}

function createRoom(clock: () => number = () => 1_000) {
  const sql = new MemorySqlFake();
  const bucket = new FakeBucket();
  const sockets: Array<{
    send: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    deserializeAttachment: () => { participantId: string };
  }> = [];
  const context = {
    storage: { sql, setAlarm: vi.fn(async () => undefined) },
    acceptWebSocket: vi.fn(),
    getWebSockets: vi.fn(() => sockets),
  } as unknown as DurableObjectState;
  const env = {
    APP_ENV: "development",
    MAX_PARTICIPANTS: "12",
    MAX_UPLOAD_BYTES: "2147483648",
    ROOM_TTL_SECONDS: "86400",
    RECONNECT_GRACE_SECONDS: "120",
    UPLOAD_START_BUFFER_SECONDS: "120",
    JWT_SECRET: "test-jwt-secret-that-is-long-enough-for-validation",
    TURNSTILE_SITE_KEY: "test-site-key",
    MEDIA: bucket,
    R2_ACCOUNT_ID: "account",
    R2_BUCKET_NAME: "bucket",
    R2_ACCESS_KEY_ID: "access",
    R2_SECRET_ACCESS_KEY: "secret",
  } as unknown as Env;
  return {
    room: new Room(context, env, clock),
    bucket,
    sockets,
  };
}

function request(duration = 60): CreateVideoRequest {
  return {
    version: 1,
    originalName: "movie.mp4",
    inputSizeBytes: 1_000,
    fingerprint: "fingerprint-1",
    selectedVideoStream: 0,
    selectedAudioStream: 1,
    selectedSubtitleStream: null,
    files: [
      { name: "init.mp4", duration: 0 },
      { name: "seg_000.m4s", duration },
      { name: "seg_001.m4s", duration },
    ],
  };
}

describe("room video upload", () => {
  it("rejects an oversized file and a viewer upload", async () => {
    const { room } = createRoom();
    const host = await room.createRoom(roomId, "Host", 1_000);
    const viewer = await room.join("Viewer", 1_100);

    await expect(
      room.createVideo(viewer.token, request(), 1_200),
    ).rejects.toMatchObject({ code: "NOT_HOST", statusCode: 403 });
    await expect(
      room.createVideo(
        host.token,
        { ...request(), inputSizeBytes: 3_000_000_000 },
        1_200,
      ),
    ).rejects.toMatchObject({ code: "FILE_TOO_LARGE", statusCode: 413 });
  });

  it("signs every file once, updates the live playlist, and starts at the buffer", async () => {
    const now = 1_000;
    const { room, bucket, sockets } = createRoom(() => now);
    const host = await room.createRoom(roomId, "Host", now);
    const created = await room.createVideo(host.token, request(), now);
    const uploadJoiner = await room.join("Upload joiner", now + 1);
    expect(uploadJoiner.snapshot.video).toMatchObject({
      id: created.videoId,
      status: "uploading",
      uploadedThroughSeconds: 0,
      playback: { status: "idle", version: 0 },
    });

    expect(created.files.map((file) => file.name)).toEqual([
      "init.mp4",
      "seg_000.m4s",
      "seg_001.m4s",
    ]);
    expect(created.livePlaylistUrl).toBe(
      `/playlists/${roomId}/${created.videoId}/live.m3u8`,
    );
    expect(created.files[0]?.uploadUrl).toContain("r2.cloudflarestorage.com");
    expect(created.files[0]?.playbackUrl.startsWith("/media/")).toBe(true);

    const playlistFor = (names: string[]) =>
      buildRemotePlaylist({
        entries: [
          { name: "seg_000.m4s", durationSeconds: 60 },
          { name: "seg_001.m4s", durationSeconds: 60 },
        ],
        uploaded: new Map(
          names.map((name) => [
            name,
            { playbackUrl: stableMediaPath(roomId, created.videoId, name) },
          ]),
        ),
        complete: false,
      });

    await expect(
      room.videoProgress(
        host.token,
        created.videoId,
        playlistFor(["init.mp4", "seg_000.m4s"]),
        now,
      ),
    ).rejects.toMatchObject({ code: "OBJECT_MISSING" });

    bucket.objects.set(
      `rooms/${roomId}/videos/${created.videoId}/init.mp4`,
      "init",
    );
    bucket.objects.set(
      `rooms/${roomId}/videos/${created.videoId}/seg_000.m4s`,
      "one",
    );
    await room.videoProgress(
      host.token,
      created.videoId,
      playlistFor(["init.mp4", "seg_000.m4s"]),
      now,
    );
    expect((await room.restore(host.token, now)).video?.playback.status).toBe(
      "idle",
    );
    expect(
      bucket.objects.get(`rooms/${roomId}/videos/${created.videoId}/live.m3u8`),
    ).toContain("#EXT-X-PLAYLIST-TYPE:EVENT");

    bucket.objects.set(
      `rooms/${roomId}/videos/${created.videoId}/seg_001.m4s`,
      "two",
    );
    const hostSocket = {
      send: vi.fn(),
      close: vi.fn(),
      deserializeAttachment: () => ({
        participantId: host.snapshot.selfParticipantId,
      }),
    };
    const viewer = await room.join("Viewer", now + 2);
    const viewerSocket = {
      send: vi.fn(),
      close: vi.fn(),
      deserializeAttachment: () => ({
        participantId: viewer.snapshot.selfParticipantId,
      }),
    };
    sockets.push(hostSocket);
    sockets.push(viewerSocket);
    await room.videoProgress(
      host.token,
      created.videoId,
      playlistFor(["init.mp4", "seg_000.m4s", "seg_001.m4s"]),
      now,
    );
    const started = (await room.restore(host.token, now)).video;
    expect(started?.uploadedThroughSeconds).toBe(120);
    expect(started?.playback.status).toBe("playing");
    expect(JSON.stringify(hostSocket.send.mock.calls)).toContain(
      "playback:changed",
    );
    expect(JSON.stringify(viewerSocket.send.mock.calls)).toContain(
      "playback:changed",
    );

    const playbackJoiner = await room.join("Playback joiner", now + 3);
    expect(playbackJoiner.snapshot.video).toMatchObject({
      id: created.videoId,
      status: "uploading",
      uploadedThroughSeconds: 120,
      playback: { status: "playing", positionSeconds: 0, version: 1 },
    });

    await room.webSocketMessage(
      hostSocket as unknown as WebSocket,
      JSON.stringify({
        version: 1,
        type: "playback:seek",
        positionSeconds: 121,
      }),
    );
    expect(JSON.stringify(hostSocket.send.mock.calls)).toContain(
      "SEEK_OUT_OF_RANGE",
    );
  });

  it("deletes the previous video immediately when the host replaces it", async () => {
    const { room, bucket } = createRoom();
    const host = await room.createRoom(roomId, "Host", 1_000);
    const first = await room.createVideo(host.token, request(), 1_100);
    bucket.objects.set(
      `rooms/${roomId}/videos/${first.videoId}/init.mp4`,
      "init",
    );
    const second = await room.createVideo(host.token, request(), 1_200);

    expect(second.videoId).not.toBe(first.videoId);
    expect(bucket.deleted).toContain(
      `rooms/${roomId}/videos/${first.videoId}/init.mp4`,
    );
    expect((await room.restore(host.token, 1_300)).video?.id).toBe(
      second.videoId,
    );
  });

  it("returns only missing objects on resume and denies media without a session", async () => {
    const { room, bucket } = createRoom();
    const host = await room.createRoom(roomId, "Host", 1_000);
    const viewer = await room.join("Viewer", 1_100);
    const created = await room.createVideo(host.token, request(), 1_200);
    bucket.objects.set(
      `rooms/${roomId}/videos/${created.videoId}/init.mp4`,
      "init",
    );
    bucket.objects.set(
      `rooms/${roomId}/videos/${created.videoId}/seg_000.m4s`,
      "one",
    );
    await room.videoProgress(
      host.token,
      created.videoId,
      buildRemotePlaylist({
        entries: [
          { name: "seg_000.m4s", durationSeconds: 60 },
          { name: "seg_001.m4s", durationSeconds: 60 },
        ],
        uploaded: new Map(
          ["init.mp4", "seg_000.m4s"].map((name) => [
            name,
            { playbackUrl: stableMediaPath(roomId, created.videoId, name) },
          ]),
        ),
        complete: false,
      }),
      1_300,
    );

    const resumed = await room.resumeVideo(
      host.token,
      created.videoId,
      "fingerprint-1",
      1_400,
    );
    expect(resumed.missing.map((file) => file.name)).toEqual(["seg_001.m4s"]);
    await expect(
      room.authorizeMedia(viewer.token, created.videoId, "seg_000.m4s", 1_500),
    ).resolves.toContain("seg_000.m4s");
    await expect(
      room.authorizeMedia("missing", created.videoId, "seg_000.m4s", 1_500),
    ).rejects.toMatchObject({ statusCode: 401 });
  });
});
