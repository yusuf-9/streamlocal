import { env } from "cloudflare:workers";
import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { expect, test } from "vitest";
import { RoomRepository } from "../../worker/core/rooms/repository";

const fixture = () => ({
  roomId: crypto.randomUUID(),
  participantId: crypto.randomUUID(),
  displayName: "Ada",
  createdAt: 1_000,
  expiresAt: 9_000,
});

test("missing lookup stays read-only and failed creation rolls back migrations", async () => {
  const input = fixture();
  await runInDurableObject(
    env.ROOMS.getByName(input.roomId),
    (_room, context) => {
      const repo = new RoomRepository(context.storage);
      const catalog = () =>
        context.storage.sql
          .exec("SELECT name FROM sqlite_schema WHERE type = 'table'")
          .toArray();
      expect(repo.findRoom()).toBeNull();
      expect(catalog()).toEqual([]);
      expect(() =>
        repo.initialize({ ...input, expiresAt: input.createdAt }),
      ).toThrow();
      expect(catalog()).toEqual([]);
      expect(repo.findRoom()).toBeNull();
    },
  );
});

test("creation commits one version, room, initial host and playback atomically", async () => {
  const input = fixture();
  const room = env.ROOMS.getByName(input.roomId);
  await runInDurableObject(room, (_room, context) => {
    expect(new RoomRepository(context.storage).initialize(input)).toBe(true);
  });
  await evictDurableObject(room);
  await runInDurableObject(room, (_room, context) => {
    const reopened = new RoomRepository(context.storage);
    expect(reopened.initialize(input)).toBe(false);
    expect(reopened.findRoom()).toEqual({
      id: input.roomId,
      createdAt: input.createdAt,
      expiresAt: input.expiresAt,
      status: "ACTIVE",
      hostParticipantId: input.participantId,
    });
    const sql = context.storage.sql;
    expect(sql.exec("SELECT version FROM schema_migrations").toArray()).toEqual(
      [{ version: 1 }],
    );
    expect(sql.exec("SELECT status FROM participants").one().status).toBe(
      "DISCONNECTED",
    );
    expect(sql.exec("SELECT status FROM room_playback").one().status).toBe(
      "IDLE",
    );
    expect(() =>
      sql.exec("UPDATE rooms SET host_participant_id = ?", crypto.randomUUID()),
    ).toThrow();
    expect(() =>
      sql.exec("UPDATE participants SET status = 'UNKNOWN'"),
    ).toThrow();
  });
});

test("legacy data is recognized and preserved", async () => {
  const input = fixture();
  await runInDurableObject(
    env.ROOMS.getByName(input.roomId),
    (_room, context) => {
      const sql = context.storage.sql;
      sql.exec("CREATE TABLE room_data (room_id TEXT PRIMARY KEY)");
      sql.exec("INSERT INTO room_data VALUES (?)", input.roomId);
      const repo = new RoomRepository(context.storage);
      expect(repo.findRoom()).toBeNull();
      expect(repo.initialize(input)).toBe(false);
      expect(sql.exec("SELECT room_id FROM room_data").one().room_id).toBe(
        input.roomId,
      );
      expect(
        sql
          .exec("SELECT name FROM sqlite_schema WHERE type = 'table'")
          .toArray(),
      ).toEqual([{ name: "room_data" }]);
    },
  );
});
