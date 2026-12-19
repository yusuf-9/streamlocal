import { env, exports } from "cloudflare:workers";
import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { expect, test, vi } from "vitest";
import {
  admissionResponseSchema,
  type AdmissionResponse,
} from "../../src/shared/contracts/http";
import {
  parseServerFrame,
  type ServerMessage,
  type VoiceRequest,
} from "../../src/shared/contracts/realtime";
import { NOW, type TestRoom } from "./worker";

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
    frames,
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
        subscriptionId: crypto.randomUUID(),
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
      payload: {
        publicationId,
        subscriptionId: subscription.payload.subscriptionId,
        description: answer,
      },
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

async function prepareSubscription() {
  const host = await admit("Host");
  const guest = await admit("Guest", host.roomId);
  const publisher = await connect(host);
  const listener = await connect(guest);
  const stub = env.ROOMS.getByName(host.roomId);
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
      subscriptionId: crypto.randomUUID(),
      remove: false,
    },
  } as const;
  return { host, guest, publisher, listener, stub, request, publicationId };
}

test("an unexpected subscription failure releases the guard and keeps the locator private", async () => {
  const { publisher, listener, stub, request, guest, publicationId } =
    await prepareSubscription();
  const diagnostic = vi
    .spyOn(console, "error")
    .mockImplementation(() => undefined);
  try {
    await stub.setVoiceSubscriptionFailure("unexpected");
    listener.send("unexpected", request);
    expect((await listener.waitFor("error", "unexpected")).payload.code).toBe(
      "UNAVAILABLE",
    );
    expect(diagnostic).toHaveBeenCalledExactlyOnceWith({
      event: "voice.command.failed",
      command: "voice.subscribe",
      category: "unexpected-value",
      durationMs: 0,
      code: "UNAVAILABLE",
    });
    expect(
      await runInDurableObject(
        stub,
        (_room, context) =>
          context.storage.sql
            .exec(
              "SELECT publication_id AS pending_track_id FROM voice_subscriptions WHERE mid IS NULL AND participant_id=?",
              guest.participantId,
            )
            .one().pending_track_id,
      ),
    ).toBe(publicationId);
    listener.send("remove", {
      ...request,
      payload: { ...request.payload, remove: true },
    });
    await listener.waitFor("voice.subscribed", "remove");
    await stub.setDiscoveredVoiceMids(["lost"]);
    await runDurableObjectAlarm(stub);
    expect(await stub.closedVoiceMids()).toEqual(["lost"]);
  } finally {
    diagnostic.mockRestore();
    publisher.socket.close();
    listener.socket.close();
  }
});

async function exerciseConcurrentCommands(
  room: TestRoom,
  receiver: WebSocket,
  sender: WebSocket,
  request: Awaited<ReturnType<typeof prepareSubscription>>["request"],
) {
  await room.webSocketMessage(
    receiver,
    JSON.stringify({
      ...request,
      requestId: "busy",
    }),
  );
  await room.webSocketMessage(
    sender,
    JSON.stringify({
      type: "chat.send",
      requestId: "chat",
      payload: { clientMessageId: "chat", body: "Hello" },
    }),
  );
  await room.webSocketMessage(
    sender,
    JSON.stringify({
      type: "playback.pause",
      requestId: "playback",
      payload: { positionSeconds: 0 },
    }),
  );
  await room.webSocketMessage(
    sender,
    JSON.stringify({
      type: "voice.turn.credentials",
      requestId: "turn",
      payload: {},
    }),
  );
}

async function verifyConcurrentCommands({
  listener,
  publisher,
}: Awaited<ReturnType<typeof prepareSubscription>>) {
  expect((await listener.waitFor("error", "busy")).payload.code).toBe(
    "UNAVAILABLE",
  );
  await publisher.waitFor("chat.sent", "chat");
  expect((await publisher.waitFor("error", "playback")).payload.code).toBe(
    "INVALID_INPUT",
  );
  await publisher.waitFor("voice.turn.credentials.issued", "turn");
  expect(
    listener.frames.some(
      (frame) => frame.type === "voice.turn.credentials.issued",
    ),
  ).toBe(false);
}

test.each([
  "receiver leaves",
  "receiver replaced",
  "publisher leaves",
  "membership revoked",
])(
  "subscription finishing after %s respects receiver authority",
  async (change) => {
    const setup = await prepareSubscription();
    const { host, guest, publisher, listener, stub, request, publicationId } =
      setup;
    try {
      await runInDurableObject(stub, async (room, context) => {
        const [receiver] = context.getWebSockets(guest.participantId);
        const [sender] = context.getWebSockets(host.participantId);
        const release = room.deferAllocation();
        const pending = room.webSocketMessage(
          receiver,
          JSON.stringify({ ...request, requestId: "pending" }),
        );
        let replacement: typeof listener | undefined;
        try {
          await vi.waitFor(() =>
            expect(
              context.storage.sql
                .exec(
                  "SELECT publication_id AS pending_track_id FROM voice_subscriptions WHERE mid IS NULL AND participant_id=?",
                  guest.participantId,
                )
                .one().pending_track_id,
            ).toBe(publicationId),
          );
          await exerciseConcurrentCommands(room, receiver, sender, request);
          switch (change) {
            case "receiver replaced":
              replacement = await connect(guest);
              break;
            case "membership revoked":
              context.storage.sql.exec(
                "UPDATE participants SET status='LEFT',left_at=? WHERE id=?",
                NOW,
                guest.participantId,
              );
              break;
            default:
              await room.webSocketMessage(
                change === "receiver leaves" ? receiver : sender,
                JSON.stringify({
                  type: "room.leave",
                  requestId: "leave",
                  payload: {},
                }),
              );
          }
        } finally {
          release();
          await pending;
          if (replacement) {
            replacement.send("restart", { type: "voice.connect", payload: {} });
            await replacement.waitFor("voice.connected", "restart");
            expect(
              replacement.frames.some(
                (frame) => frame.type === "voice.subscribed",
              ),
            ).toBe(false);
            replacement.socket.close();
          }
        }
        const subscriptions = context.storage.sql
          .exec("SELECT mid FROM voice_subscriptions")
          .toArray();
        expect(subscriptions).toEqual(
          change === "publisher leaves" ? [{ mid: "1" }] : [],
        );
      });
      await verifyConcurrentCommands(setup);
      if (change === "publisher leaves") {
        expect(
          (await listener.waitFor("voice.subscribed", "pending")).payload?.mid,
        ).toBe("1");
        listener.send("answer", {
          type: "voice.renegotiate",
          payload: {
            publicationId: request.payload.publicationId,
            subscriptionId: request.payload.subscriptionId,
            description: answer,
          },
        });
        await listener.waitFor("voice.renegotiated", "answer");
        listener.send("remove", {
          type: "voice.subscribe",
          payload: { ...request.payload, remove: true },
        });
        expect(
          (await listener.waitFor("voice.subscribed", "remove")).payload,
        ).toBeNull();
        await runDurableObjectAlarm(stub);
        expect(await stub.allClosedVoiceMids()).toContain("1");
      } else {
        expect(
          listener.frames.some((frame) => frame.type === "voice.subscribed"),
        ).toBe(false);
        if (change !== "membership revoked") {
          await runDurableObjectAlarm(stub);
          expect(await stub.closedVoiceMids()).toEqual(["1"]);
        }
      }
    } finally {
      publisher.socket.close();
      listener.socket.close();
    }
  },
);

test.each([
  { change: "leave", result: "rejected", listenOnly: true },
  { change: "leave", result: "rejected" },
  { change: "replace", result: "rejected" },
  { change: "leave", result: "published" },
  { change: "replace", result: "published" },
  { change: "leave", result: "subscribed" },
  { change: "replace", result: "subscribed" },
])(
  "stale $result after $change settles only the original allocation (case %$)",
  async ({ change, result, listenOnly }) => {
    const { publisher, listener, stub, guest, request } =
      await prepareSubscription();
    const publish = {
      type: "voice.publish",
      payload: { mid: "0", description: offer },
    } as const;
    try {
      if (result !== "published" && !listenOnly) {
        listener.send("mic", publish);
        await listener.waitFor("voice.published", "mic");
      }
      if (result === "rejected")
        await stub.setVoiceSubscriptionFailure("rejected");
      await runInDurableObject(stub, async (room, context) => {
        const [socket] = context.getWebSockets(guest.participantId);
        const release = room.deferAllocation();
        const pending = room.webSocketMessage(
          socket,
          JSON.stringify({
            ...(result === "published" ? publish : request),
            requestId: "stale",
          }),
        );
        let replacement: typeof listener | undefined;
        try {
          if (result !== "published")
            await vi.waitFor(() =>
              expect(
                context.storage.sql
                  .exec("SELECT mid FROM voice_subscriptions")
                  .toArray(),
              ).toEqual([{ mid: null }]),
            );
          if (change === "leave")
            await room.webSocketMessage(
              socket,
              JSON.stringify({
                type: "room.leave",
                requestId: "leave",
                payload: {},
              }),
            );
          else replacement = await connect(guest);
        } finally {
          release();
          await pending;
        }
        if (replacement) {
          try {
            if (result === "published") {
              replacement.send("blocked", publish);
              expect(
                (await replacement.waitFor("error", "blocked")).payload.code,
              ).toBe("UNAVAILABLE");
            }
            if (result !== "rejected") {
              replacement.send("blocked-answer", {
                type: "voice.renegotiate",
                payload: {
                  publicationId: request.payload.publicationId,
                  subscriptionId: request.payload.subscriptionId,
                  description: answer,
                },
              });
              expect(
                (await replacement.waitFor("error", "blocked-answer")).payload
                  .code,
              ).toBe("FORBIDDEN");
            }
            replacement.send("restart", { type: "voice.connect", payload: {} });
            await replacement.waitFor("voice.connected", "restart");
            if (result !== "rejected") {
              const freshId = crypto.randomUUID();
              replacement.send("recover", {
                ...request,
                payload: { ...request.payload, subscriptionId: freshId },
              });
              expect(
                (await replacement.waitFor("voice.subscribed", "recover"))
                  .payload?.mid,
              ).toBe("1");
              replacement.send("answer", {
                type: "voice.renegotiate",
                payload: {
                  publicationId: request.payload.publicationId,
                  subscriptionId: freshId,
                  description: answer,
                },
              });
              await replacement.waitFor("voice.renegotiated", "answer");
            }
            expect(
              replacement.frames.some(
                (frame) => "requestId" in frame && frame.requestId === "stale",
              ),
            ).toBe(false);
          } finally {
            replacement.socket.close();
          }
        }
        expect(
          context.storage.sql
            .exec(
              "SELECT pending_track_id,publication_id FROM voice_sessions WHERE participant_id=?",
              guest.participantId,
            )
            .toArray(),
        ).toEqual(
          change === "leave"
            ? []
            : [{ pending_track_id: null, publication_id: null }],
        );
      });
      await runDurableObjectAlarm(stub);
      const closed = await stub.allClosedVoiceMids();
      expect(closed.sort()).toEqual(
        listenOnly ? [] : result === "subscribed" ? ["0", "1"] : ["0"],
      );
      expect(
        await runInDurableObject(stub, (_room, context) =>
          context.storage.sql.exec("SELECT id FROM cleanup_tasks").toArray(),
        ),
      ).toEqual([]);
      expect(
        listener.frames.some(
          (frame) => "requestId" in frame && frame.requestId === "stale",
        ),
      ).toBe(false);
    } finally {
      listener.socket.close();
      publisher.socket.close();
    }
  },
);

test("an uncertain subscription remains fenced and journals its locator for cleanup", async () => {
  const { publisher, listener, stub, request, publicationId } =
    await prepareSubscription();
  try {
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
    expect((await listener.waitFor("error", "fenced")).payload).toEqual({
      code: "UNAVAILABLE",
      message:
        "A previous voice request is unresolved. Reconnect voice to continue.",
    });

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

test("publication failures explain the cause and log only safe correlation fields", async () => {
  const host = await admit("Host");
  const peer = await connect(host);
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const publish = {
    type: "voice.publish",
    payload: { mid: "0", description: offer },
  } as const;
  try {
    peer.send("private-token", publish);
    expect((await peer.waitFor("error", "private-token")).payload).toEqual({
      code: "UNAVAILABLE",
      message: "No voice session is active. Reconnect voice to continue.",
    });
    peer.send("start", { type: "voice.connect", payload: {} });
    await peer.waitFor("voice.connected", "start");
    await env.ROOMS.getByName(host.roomId).failPublication();
    const requestId = crypto.randomUUID();
    peer.send(requestId, publish);
    expect((await peer.waitFor("error", requestId)).payload).toEqual({
      code: "UNAVAILABLE",
      message:
        "The voice service is receiving too many requests. Try again shortly.",
    });
    expect(log.mock.calls).toEqual([
      [
        {
          event: "voice.command.failed",
          command: "voice.publish",
          category: "missing-session",
          durationMs: 0,
          code: "UNAVAILABLE",
        },
      ],
      [
        {
          event: "voice.command.failed",
          command: "voice.publish",
          requestId,
          category: "http",
          upstreamStatus: 429,
          durationMs: 0,
          code: "UNAVAILABLE",
        },
      ],
    ]);
  } finally {
    log.mockRestore();
    peer.socket.close();
  }
});

test("one microphone and two subscriptions own three sessions even with identical receiving mids", async () => {
  const { host, guest, publisher, listener, stub, request, publicationId } =
    await prepareSubscription();
  const other = await admit("Other", host.roomId);
  const third = await connect(other);
  const microphone = {
    type: "voice.publish",
    payload: { mid: "0", description: offer },
  } as const;
  try {
    third.send("start", { type: "voice.connect", payload: {} });
    await third.waitFor("voice.connected", "start");
    third.send("mic", microphone);
    const second = (await third.waitFor("voice.published", "mic")).payload
      .session.publicationId!;
    const firstId = crypto.randomUUID(),
      secondId = crypto.randomUUID();
    const first = {
      ...request,
      payload: { ...request.payload, subscriptionId: firstId },
    };
    listener.send("first", first);
    listener.send("second", {
      type: "voice.subscribe",
      payload: {
        participantId: other.participantId,
        publicationId: second,
        subscriptionId: secondId,
        remove: false,
      },
    });
    listener.send("own", microphone);
    const own = (await listener.waitFor("voice.published", "own")).payload
      .session.publicationId;
    for (const name of ["first", "second"])
      expect(
        (await listener.waitFor("voice.subscribed", name)).payload?.mid,
      ).toBe("1");
    const sessions = () =>
      runInDurableObject(stub, (_room, context) =>
        context.storage.sql
          .exec(
            "SELECT sfu_session_id, publication_id FROM voice_sessions WHERE participant_id=? UNION ALL SELECT sfu_session_id, publication_id FROM voice_subscriptions WHERE participant_id=?",
            guest.participantId,
            guest.participantId,
          )
          .toArray(),
      );
    const initial = await sessions();
    expect(new Set(initial.map((row) => row.sfu_session_id)).size).toBe(3);
    listener.send("wrong", {
      type: "voice.renegotiate",
      payload: { publicationId, subscriptionId: secondId, description: answer },
    });
    expect((await listener.waitFor("error", "wrong")).payload.code).toBe(
      "FORBIDDEN",
    );
    for (const [id, sub] of [
      [second, secondId],
      [publicationId, firstId],
    ]) {
      listener.send(id, {
        type: "voice.renegotiate",
        payload: {
          publicationId: id,
          subscriptionId: sub,
          description: answer,
        },
      });
      await listener.waitFor("voice.renegotiated", id);
    }
    listener.send("replace", {
      ...first,
      payload: { ...first.payload, subscriptionId: crypto.randomUUID() },
    });
    await listener.waitFor("voice.subscribed", "replace");
    listener.send("late", {
      ...first,
      payload: { ...first.payload, remove: true },
    });
    await listener.waitFor("voice.subscribed", "late");
    const after = await sessions();
    expect(after).toHaveLength(3);
    for (const row of initial) {
      if (row.publication_id === publicationId)
        expect(after).not.toContainEqual(row);
      else expect(after).toContainEqual(row);
    }
    expect(after.some((row) => row.publication_id === own)).toBe(true);
    listener.send("leave", { type: "room.leave", payload: {} });
    await listener.waitFor("room.left", "leave");
    await runDurableObjectAlarm(stub);
    expect((await stub.allClosedVoiceMids()).sort()).toEqual([
      "0",
      "1",
      "1",
      "1",
    ]);
  } finally {
    publisher.socket.close();
    listener.socket.close();
    third.socket.close();
  }
});

test("an uncertain receiver answer cannot be replayed even after eviction", async () => {
  const { publisher, listener, stub, request, publicationId } =
    await prepareSubscription();
  try {
    listener.send("receive", request);
    await listener.waitFor("voice.subscribed", "receive");
    await stub.failAnswer();
    const command = {
      type: "voice.renegotiate",
      payload: {
        publicationId,
        subscriptionId: request.payload.subscriptionId,
        description: answer,
      },
    } as const;
    listener.send("answer", command);
    expect((await listener.waitFor("error", "answer")).payload.code).toBe(
      "UNAVAILABLE",
    );
    await evictDurableObject(stub);
    listener.send("replay", command);
    expect((await listener.waitFor("error", "replay")).payload.code).toBe(
      "FORBIDDEN",
    );
    listener.send("fresh", {
      ...request,
      payload: { ...request.payload, subscriptionId: crypto.randomUUID() },
    });
    expect(
      (await listener.waitFor("voice.subscribed", "fresh")).payload?.mid,
    ).toBe("1");
  } finally {
    listener.socket.close();
    publisher.socket.close();
  }
});
