import { env, exports } from "cloudflare:workers";
import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { expect, test } from "vitest";
import {
  admissionResponseSchema,
  type AdmissionResponse,
} from "../../src/shared/contracts/http";
import {
  parseServerFrame,
  type ServerMessage,
  type VoiceRequest,
} from "../../src/shared/contracts/realtime";
import { NOW } from "./worker";

const origin = "http://fixture.invalid";
const offer = {
  type: "offer",
  sdp: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendonly\r\na=mid:0\r\n",
} as const;
const answer = { type: "answer", sdp: "fixture-answer" } as const;

async function admit(
  name: string,
  roomId?: string,
): Promise<AdmissionResponse> {
  const path = roomId
    ? `/api/rooms/${roomId}/join`
    : "/api/rooms/create-and-join";
  const response = await exports.default.fetch(origin + path, {
    method: "POST",
    body: JSON.stringify({ displayName: name, turnstileToken: "fixture" }),
  });
  return admissionResponseSchema.parse(await response.json());
}

async function connect(admission: AdmissionResponse) {
  const response = await exports.default.fetch(
    origin + `/api/rooms/${admission.roomId}/ws`,
    {
      headers: {
        Origin: origin,
        Upgrade: "websocket",
        "Sec-WebSocket-Protocol": `room-v1, ${admission.token}`,
      },
    },
  );
  const socket = response.webSocket;
  if (!socket) throw new Error("Expected room socket.");
  const frames: ServerMessage[] = [];
  socket.addEventListener("message", ({ data }) => {
    const frame = parseServerFrame(data);
    if (frame) frames.push(frame);
  });
  socket.accept();

  async function waitFor<T extends ServerMessage["type"]>(
    type: T,
    id?: string,
  ) {
    const isMatch = (
      frame: ServerMessage,
    ): frame is Extract<ServerMessage, { type: T }> =>
      frame.type === type &&
      (id === undefined || ("requestId" in frame && frame.requestId === id));
    for (let index = 0; index < 50; index++) {
      const frame = frames.find(isMatch);
      if (frame) return frame;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Expected ${type}`);
  }

  const snapshot = (await waitFor("room.snapshot")).payload;
  return {
    snapshot,
    waitFor,
    socket,
    send: (
      requestId: string,
      command: VoiceRequest | { type: "room.leave"; payload: object },
    ) => socket.send(JSON.stringify({ ...command, requestId })),
  };
}

test("signaling derives targets in the room and keeps provider-only data out of snapshots", async () => {
  const host = await admit("Host");
  const guest = await admit("Guest", host.roomId);
  const external = await admit("External");
  const publisher = await connect(host);
  const listener = await connect(guest);
  const unrelated = await connect(external);
  try {
    publisher.send("turn", { type: "voice.turn.credentials", payload: {} });
    expect(
      (await publisher.waitFor("voice.turn.credentials.issued", "turn")).payload
        .iceServers,
    ).toEqual([
      {
        urls: "turn:fixture.invalid",
        username: "fixture-user",
        credential: "fixture-password",
      },
    ]);
    for (const peer of [publisher, listener, unrelated]) {
      peer.send("start", { type: "voice.connect", payload: {} });
      await peer.waitFor("voice.connected", "start");
    }
    publisher.send("bad-offer", {
      type: "voice.publish",
      payload: {
        mid: "0",
        description: { ...offer, sdp: offer.sdp.replace("m=audio", "m=video") },
      },
    });
    expect((await publisher.waitFor("error", "bad-offer")).payload.code).toBe(
      "INVALID_INPUT",
    );
    publisher.send("publish", {
      type: "voice.publish",
      payload: { mid: "0", description: offer },
    });
    const publication = (await publisher.waitFor("voice.published", "publish"))
      .payload.session;
    const publicationId = publication.publicationId;
    if (!publicationId) throw new Error("Expected publication.");
    const subscription = {
      type: "voice.subscribe",
      payload: {
        participantId: host.participantId,
        publicationId,
        remove: false,
      },
    } as const;
    expect((await listener.waitFor("voice.track.published")).payload).toEqual(
      publication,
    );
    unrelated.send("cross-room", subscription);
    expect((await unrelated.waitFor("error", "cross-room")).payload.code).toBe(
      "FORBIDDEN",
    );
    listener.send("subscribe", subscription);
    expect(
      (await listener.waitFor("voice.subscribed", "subscribe")).payload?.mid,
    ).toBe("1");
    listener.send("overlap", subscription);
    expect((await listener.waitFor("error", "overlap")).payload.code).toBe(
      "FORBIDDEN",
    );
    listener.send("answer", {
      type: "voice.renegotiate",
      payload: { description: answer },
    });
    await listener.waitFor("voice.renegotiated", "answer");

    publisher.send("muted", {
      type: "voice.mute",
      payload: { micStatus: "MUTED" },
    });
    expect(
      (await publisher.waitFor("voice.mute.updated", "muted")).payload
        .publicationId,
    ).toBe(publicationId);
    const recovered = await connect(guest);
    try {
      expect(recovered.snapshot.voiceSessions).toContainEqual(
        expect.objectContaining({
          participantId: host.participantId,
          micStatus: "MUTED",
          publicationId,
        }),
      );
      const wire = JSON.stringify(recovered.snapshot);
      for (const privateValue of [
        "fixture-password",
        "fixture-answer",
        "sessionId",
        "speaking",
      ])
        expect(wire).not.toContain(privateValue);
    } finally {
      recovered.socket.close();
    }
  } finally {
    for (const peer of [publisher, listener, unrelated]) peer.socket.close();
  }
});

test("leaving withdraws the track and persists closure retry without ending the room", async () => {
  const host = await admit("Host");
  const guest = await admit("Guest", host.roomId);
  const publisher = await connect(host);
  const peer = await connect(guest);
  const stub = env.ROOMS.getByName(host.roomId);
  try {
    publisher.send("start", { type: "voice.connect", payload: {} });
    await publisher.waitFor("voice.connected", "start");
    publisher.send("publish", {
      type: "voice.publish",
      payload: { mid: "0", description: offer },
    });
    await publisher.waitFor("voice.published", "publish");
    await stub.denyVoiceCleanup(true);
    publisher.send("leave", { type: "room.leave", payload: {} });
    await publisher.waitFor("room.left", "leave");
    expect(
      (await peer.waitFor("voice.track.removed")).payload.publicationId,
    ).toBeNull();
    await runDurableObjectAlarm(stub);
    await runInDurableObject(stub, (_room, context) => {
      expect(
        context.storage.sql
          .exec(
            "SELECT attempt_count FROM cleanup_tasks WHERE resource_type = 'SFU_SESSION'",
          )
          .one().attempt_count,
      ).toBe(1);
      expect(
        context.storage.sql
          .exec("SELECT COUNT(*) AS total FROM voice_sessions")
          .one().total,
      ).toBe(0);
      expect(
        context.storage.sql.exec("SELECT status FROM rooms").one().status,
      ).toBe("ACTIVE");
    });
    await stub.denyVoiceCleanup(false);
    await stub.setTime(NOW + 5_000);
    await runDurableObjectAlarm(stub);
    await runInDurableObject(stub, (_room, context) => {
      expect(
        context.storage.sql
          .exec("SELECT COUNT(*) AS total FROM cleanup_tasks")
          .one().total,
      ).toBe(0);
    });
  } finally {
    publisher.socket.close();
    peer.socket.close();
  }
});

test("an uncertain subscription remains fenced and journals its locator for cleanup", async () => {
  const host = await admit("Host");
  const guest = await admit("Guest", host.roomId);
  const publisher = await connect(host);
  const listener = await connect(guest);
  const stub = env.ROOMS.getByName(host.roomId);
  try {
    for (const peer of [publisher, listener]) {
      peer.send("start", { type: "voice.connect", payload: {} });
      await peer.waitFor("voice.connected", "start");
    }
    publisher.send("publish", {
      type: "voice.publish",
      payload: { mid: "0", description: offer },
    });
    const { publicationId } = (
      await publisher.waitFor("voice.published", "publish")
    ).payload.session;
    if (!publicationId) throw new Error("Expected publication.");
    const request = {
      type: "voice.subscribe",
      payload: {
        participantId: host.participantId,
        publicationId,
        remove: false,
      },
    } as const;
    await stub.setVoiceSubscriptionFailure("rejected");
    listener.send("rejected", request);
    expect((await listener.waitFor("error", "rejected")).payload.code).toBe(
      "NOT_FOUND",
    );

    await stub.setVoiceSubscriptionFailure("uncertain");
    listener.send("lost", request);
    expect((await listener.waitFor("error", "lost")).payload.code).toBe(
      "UNAVAILABLE",
    );
    await stub.setVoiceSubscriptionFailure(null);
    listener.send("fenced", request);
    expect((await listener.waitFor("error", "fenced")).payload.code).toBe(
      "UNAVAILABLE",
    );

    await stub.denyVoiceCleanup(true);
    listener.send("leave", { type: "room.leave", payload: {} });
    await listener.waitFor("room.left", "leave");
    await runDurableObjectAlarm(stub);
    await runInDurableObject(stub, (_room, context) => {
      const task = context.storage.sql
        .exec<{ resource_identifier: string; attempt_count: number }>(
          "SELECT resource_identifier, attempt_count FROM cleanup_tasks WHERE resource_type = 'SFU_SESSION'",
        )
        .one();
      expect(JSON.parse(task.resource_identifier)).toEqual({
        sessionId: expect.any(String),
        mids: [],
        pendingTrackId: publicationId,
      });
      expect(task.attempt_count).toBe(1);
    });
    expect(await stub.closedVoiceMids()).toEqual([]);
    await stub.setDiscoveredVoiceMids(["receiver-mid"]);
    await stub.setTime(NOW + 5_000);
    await runDurableObjectAlarm(stub);
    await runInDurableObject(stub, (_room, context) => {
      const task = context.storage.sql
        .exec<{ resource_identifier: string; attempt_count: number }>(
          "SELECT resource_identifier, attempt_count FROM cleanup_tasks WHERE resource_type = 'SFU_SESSION'",
        )
        .one();
      expect(JSON.parse(task.resource_identifier)).toEqual({
        sessionId: expect.any(String),
        mids: ["receiver-mid"],
      });
      expect(task.attempt_count).toBe(2);
    });
    expect(await stub.closedVoiceMids()).toEqual(["receiver-mid"]);
    await evictDurableObject(stub);
    await stub.setTime(NOW + 15_000);
    await runDurableObjectAlarm(stub);
    expect(await stub.closedVoiceMids()).toEqual(["receiver-mid"]);
    await runInDurableObject(stub, (_room, context) => {
      expect(
        context.storage.sql
          .exec("SELECT COUNT(*) AS total FROM cleanup_tasks")
          .one().total,
      ).toBe(0);
    });
  } finally {
    publisher.socket.close();
    listener.socket.close();
  }
});

test("legacy audio REST routes stay absent", async () => {
  const host = await admit("Host");
  for (const route of ["turn", "publish", "subscribe", "answer"]) {
    const response = await exports.default.fetch(
      origin + `/api/rooms/${host.roomId}/audio/${route}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${host.token}` },
      },
    );
    expect(response.status).toBe(404);
  }
});

test("a missing SFU session completes independently of a malformed locator", async () => {
  const host = await admit("Host");
  const stub = env.ROOMS.getByName(host.roomId);
  const malformed = crypto.randomUUID();
  await stub.setDiscoveredVoiceMids(null);
  await runInDurableObject(stub, (_room, context) => {
    const insert =
      "INSERT INTO cleanup_tasks(id,resource_type,resource_identifier,next_retry_at,created_at) VALUES(?,'SFU_SESSION',?,?,?)";
    context.storage.sql.exec(insert, malformed, "{", NOW, NOW);
    context.storage.sql.exec(
      insert,
      crypto.randomUUID(),
      JSON.stringify({
        sessionId: "fixture",
        pendingTrackId: crypto.randomUUID(),
        mids: ["known"],
      }),
      NOW,
      NOW,
    );
  });
  await runDurableObjectAlarm(stub);
  expect(await stub.closedVoiceMids()).toEqual([]);
  expect(
    await runInDurableObject(stub, (_room, context) =>
      context.storage.sql
        .exec("SELECT id,attempt_count,next_retry_at FROM cleanup_tasks")
        .toArray(),
    ),
  ).toEqual([{ id: malformed, attempt_count: 1, next_retry_at: NOW + 5000 }]);
});
