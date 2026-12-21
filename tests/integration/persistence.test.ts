import { env } from "cloudflare:workers";
import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { expect, test } from "vitest";
import { roomMigrations } from "../../worker/core/rooms/schema";
import { RoomRepository } from "../../worker/core/rooms/repository";

const fixture = () => ({
  roomId: crypto.randomUUID(),
  participantId: crypto.randomUUID(),
  name: "Movie night",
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
      name: "Movie night",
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
        { version: 6 },
        { version: 7 },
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
      sql.exec("ALTER TABLE rooms DROP COLUMN name");
      sql.exec("DROP TABLE voice_media_sessions");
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
      { version: 6 },
      { version: 7 },
    ]);
    expect(
      context.storage.sql.exec("SELECT * FROM voice_media_sessions").toArray(),
    ).toEqual([]);
    expect(repo.findRoom()?.hostParticipantId).toBe(input.participantId);
  });
});

test("retires a version 2 voice summary without deleting its participant", async () => {
  const input = fixture();
  const room = env.ROOMS.getByName(input.roomId);
  await runInDurableObject(room, (_room, context) => {
    const repo = new RoomRepository(context.storage);
    expect(repo.initialize(input)).toBe(true);
    context.storage.transactionSync(() => {
      const { sql } = context.storage;
      sql.exec("ALTER TABLE rooms DROP COLUMN name");
      sql.exec("DROP TABLE voice_media_sessions");
      for (const statement of roomMigrations[1].statements) sql.exec(statement);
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
      context.storage.sql.exec("SELECT * FROM voice_media_sessions").toArray(),
    ).toEqual([]);
    expect(new RoomRepository(context.storage).participants()[0].id).toBe(
      input.participantId,
    );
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
      sql.exec("DELETE FROM schema_migrations WHERE version>=5");
      sql.exec("ALTER TABLE rooms DROP COLUMN name");
      sql.exec("DROP TABLE voice_media_sessions");
      for (const migration of [roomMigrations[1], roomMigrations[2]])
        for (const statement of migration.statements) sql.exec(statement);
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
      expect(sql.exec("SELECT * FROM voice_media_sessions").toArray()).toEqual(
        [],
      );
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

test("version 6 journals dedicated publishers and uncertain receiver allocations", async () => {
  const input = fixture();
  await runInDurableObject(
    env.ROOMS.getByName(input.roomId),
    (_room, context) => {
      const repo = new RoomRepository(context.storage);
      expect(repo.initialize(input)).toBe(true);
      const { sql } = context.storage;
      sql.exec("DELETE FROM schema_migrations WHERE version>=6");
      sql.exec("ALTER TABLE rooms DROP COLUMN name");
      sql.exec("DROP TABLE voice_media_sessions");
      for (const migration of [
        roomMigrations[1],
        roomMigrations[2],
        roomMigrations[4],
      ])
        for (const statement of migration.statements) sql.exec(statement);
      const publicationId = crypto.randomUUID();
      const publisherId = crypto.randomUUID();
      repo.insertParticipant(
        input.roomId,
        publisherId,
        "Other",
        input.createdAt,
      );
      sql.exec(
        "INSERT INTO voice_sessions(participant_id,sfu_session_id,audio_mid,status,mic_status,updated_at) VALUES(?,'old','0','CONNECTED','UNMUTED',1000)",
        input.participantId,
      );
      sql.exec(
        "INSERT INTO voice_subscriptions VALUES(?,?,?,?,'receiver',NULL,0)",
        input.participantId,
        publisherId,
        publicationId,
        crypto.randomUUID(),
      );
      expect(repo.findRoom()?.id).toBe(input.roomId);
      expect(sql.exec("SELECT * FROM voice_media_sessions").toArray()).toEqual(
        [],
      );
      expect(
        sql
          .exec("SELECT resource_identifier FROM cleanup_tasks")
          .toArray()
          .map((row) => JSON.parse(String(row.resource_identifier))),
      ).toEqual(
        expect.arrayContaining([
          { sessionId: "old", mids: ["0"] },
          { sessionId: "receiver", pendingTrackId: publicationId, mids: [] },
        ]),
      );
    },
  );
});
