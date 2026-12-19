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

test("creation commits current migrations, room, initial host and playback atomically", async () => {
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
      [
        { version: 1 },
        { version: 2 },
        { version: 3 },
        { version: 4 },
        { version: 5 },
      ],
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

test("migrates a previously initialized room without losing admission or playback", async () => {
  const input = fixture();
  const room = env.ROOMS.getByName(input.roomId);
  await runInDurableObject(room, (_room, context) => {
    const repo = new RoomRepository(context.storage);
    expect(repo.initialize(input)).toBe(true);
    context.storage.transactionSync(() => {
      const { sql } = context.storage;
      sql.exec("DROP TABLE voice_subscriptions");
      sql.exec("DROP TABLE voice_sessions");
      sql.exec("ALTER TABLE uploads DROP COLUMN start_id");
      sql.exec("ALTER TABLE uploads DROP COLUMN sweep_at");
      sql.exec("DELETE FROM schema_migrations WHERE version >= 2");
    });
  });
  await evictDurableObject(room);
  await runInDurableObject(room, (_room, context) => {
    const repo = new RoomRepository(context.storage);
    expect(repo.findRoom()?.hostParticipantId).toBe(input.participantId);
    expect(repo.participants()).toHaveLength(1);
    expect(repo.playback().status).toBe("IDLE");
    expect(
      context.storage.sql
        .exec("SELECT version FROM schema_migrations ORDER BY version")
        .toArray(),
    ).toEqual([
      { version: 1 },
      { version: 2 },
      { version: 3 },
      { version: 4 },
      { version: 5 },
    ]);
    expect(
      context.storage.sql.exec("SELECT * FROM voice_sessions").toArray(),
    ).toEqual([]);
    expect(repo.findRoom()?.hostParticipantId).toBe(input.participantId);
  });
});

test("adds unresolved track locators without replacing existing voice sessions", async () => {
  const input = fixture();
  const room = env.ROOMS.getByName(input.roomId);
  await runInDurableObject(room, (_room, context) => {
    const repo = new RoomRepository(context.storage);
    expect(repo.initialize(input)).toBe(true);
    context.storage.transactionSync(() => {
      const { sql } = context.storage;
      sql.exec("ALTER TABLE voice_sessions DROP COLUMN pending_track_id");
      sql.exec(
        "ALTER TABLE voice_sessions ADD COLUMN awaiting_answer INTEGER DEFAULT 0",
      );
      sql.exec("ALTER TABLE uploads DROP COLUMN start_id");
      sql.exec("ALTER TABLE uploads DROP COLUMN sweep_at");
      sql.exec("DELETE FROM schema_migrations WHERE version >= 3");
      sql.exec(
        `INSERT INTO voice_sessions (participant_id, status, mic_status, updated_at)
         VALUES (?, 'CONNECTED', 'UNMUTED', ?)`,
        input.participantId,
        input.createdAt,
      );
    });
  });
  await evictDurableObject(room);
  await runInDurableObject(room, (_room, context) => {
    expect(new RoomRepository(context.storage).findRoom()?.id).toBe(
      input.roomId,
    );
    expect(
      context.storage.sql
        .exec(
          "SELECT participant_id, status, mic_status, pending_track_id FROM voice_sessions",
        )
        .one(),
    ).toEqual({
      participant_id: input.participantId,
      status: "CONNECTED",
      mic_status: "UNMUTED",
      pending_track_id: null,
    });
  });
});

test("version 5 journals old shared mids before retiring the shared session", async () => {
  const input = fixture();
  await runInDurableObject(
    env.ROOMS.getByName(input.roomId),
    (_room, context) => {
      const repo = new RoomRepository(context.storage);
      expect(repo.initialize(input)).toBe(true);
      const sql = context.storage.sql;
      sql.exec("DELETE FROM schema_migrations WHERE version=5");
      sql.exec(
        "ALTER TABLE voice_sessions ADD COLUMN awaiting_answer INTEGER DEFAULT 0",
      );
      sql.exec("DROP TABLE voice_subscriptions");
      sql.exec(
        "CREATE TABLE voice_subscriptions(participant_id TEXT,publication_id TEXT,mid TEXT)",
      );
      sql.exec(
        "INSERT INTO voice_sessions(participant_id,sfu_session_id,audio_mid,status,mic_status,updated_at) VALUES(?,'old','0','CONNECTED','UNMUTED',1000)",
        input.participantId,
      );
      sql.exec(
        "INSERT INTO voice_subscriptions VALUES(?,?,'1')",
        input.participantId,
        crypto.randomUUID(),
      );
      expect(repo.findRoom()?.id).toBe(input.roomId);
      expect(sql.exec("SELECT * FROM voice_sessions").toArray()).toEqual([]);
      expect(
        JSON.parse(
          String(
            sql.exec("SELECT resource_identifier FROM cleanup_tasks").one()
              .resource_identifier,
          ),
        ),
      ).toEqual({ sessionId: "old", mids: ["1", "0"] });
    },
  );
});
