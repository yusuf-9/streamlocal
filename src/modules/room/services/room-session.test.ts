import { afterEach, expect, test, vi } from "vitest";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import type { ServerMessage } from "@/shared/contracts/realtime";
import { createRoomStore } from "../store/room.store";
import type { ConnectionNotice, ConnectionState } from "./room-connection";
import type { ChatServiceNotice } from "./chat-service";
import { RoomSession, type RoomSessionNotice } from "./room-session";

const roomId = "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41";
const participantId = "183cac1d-78fe-4d42-9871-0ddb2332812c";
const successorId = "c54fc831-339e-4c76-a199-f11d6d5be799";
const videoId = "2c309fe6-1d2a-4f0d-8a8a-8d8f6a5b4c3d";
const uploadId = "a1b2c3d4-e5f6-4789-8abc-def012345678";
const publicationId = "b2c3d4e5-f6a7-4890-9bcd-ef0123456789";
const token = "test.token.value";

class FixtureSocket extends EventTarget {
  readonly send = vi.fn<(frame: string) => void>();
  readonly close = vi.fn();

  deliver(message: ServerMessage): void {
    this.dispatchEvent(
      new MessageEvent("message", { data: JSON.stringify(message) }),
    );
  }
}

const snapshot: ServerMessage = {
  type: "room.snapshot",
  payload: {
    room: {
      id: roomId,
      name: "Movie night",
      status: "ACTIVE",
      createdAt: 0,
      expiresAt: 90_000,
      hostParticipantId: participantId,
    },
    selfParticipantId: participantId,
    participants: [
      {
        id: participantId,
        displayName: "Ada",
        status: "CONNECTED",
        joinedAt: 0,
        disconnectedAt: null,
      },
    ],
    messages: [],
    video: null,
    upload: null,
    playback: { status: "IDLE", positionSeconds: 0, updatedAt: 0 },
    participantPlaybacks: [],
    voiceSessions: [],
  } as RoomSnapshot,
};

const video = {
  id: videoId,
  filename: "clip.mp4",
  fileSizeBytes: 100,
  durationSeconds: 10,
  width: 160,
  height: 90,
  frameRate: 25,
  videoCodec: "h264",
  audioCodec: null,
  hasSubtitles: false,
  availability: "UNAVAILABLE" as const,
  availableDurationSeconds: 0,
  createdAt: 1,
};

const upload = {
  id: uploadId,
  videoId,
  participantId,
  status: "UPLOADING" as const,
  totalSegments: 2,
  uploadedSegments: 1,
  createdAt: 1,
  updatedAt: 2,
  completedAt: null,
};

const voiceSession = {
  participantId,
  status: "CONNECTED" as const,
  micStatus: "MUTED" as const,
  publicationId,
  updatedAt: 3,
};

const chatMessage = {
  id: "d3bd6568-1f94-4b9f-9b8a-4f8d5f8f0f11",
  participantId,
  clientMessageId: "client-1",
  displayName: "Ada",
  body: "Hello",
  createdAt: 10,
};

function fixture() {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const sockets: FixtureSocket[] = [];
  const protocols: string[][] = [];
  const state = vi.fn();
  const terminal = vi.fn();
  const notice = vi.fn();
  const chatNotice = vi.fn<(notice: ChatServiceNotice) => void>();
  const identityCleared = vi.fn();
  const connectedSnapshotAtState: unknown[] = [];
  const terminalCleanupAtState: {
    identityClearCount: number;
    snapshot: unknown;
  }[] = [];
  const store = createRoomStore();
  const session = new RoomSession({
    origin: "https://room.invalid",
    admission: {
      roomId,
      participantId,
      token,
      createdAt: 0,
      expiresAt: 90_000,
      isHost: true,
    },
    graceMs: 3_000,
    requestTimeoutMs: 25,
    clock: Date.now,
    randomId: () => "request",
    later: (callback, delay) => {
      const timer = setTimeout(callback, delay);
      return () => clearTimeout(timer);
    },
    createSocket: (_url, offered) => {
      const socket = new FixtureSocket();
      sockets.push(socket);
      protocols.push(offered);
      return socket;
    },
    store,
    chatMaxLength: 2_000,
    clearIdentity: identityCleared,
    onState: (next: ConnectionState) => {
      state(next);
      if (next === "connected")
        connectedSnapshotAtState.push(store.getState().snapshot);
      if (next === "left" || next === "closed" || next === "unavailable")
        terminalCleanupAtState.push({
          identityClearCount: identityCleared.mock.calls.length,
          snapshot: store.getState().snapshot,
        });
    },
    onTerminal: terminal,
    onNotice: notice,
    onChatNotice: chatNotice,
  });
  session.start();
  return {
    session,
    sockets,
    protocols,
    store,
    state,
    terminal,
    notice,
    chatNotice,
    identityCleared,
    connectedSnapshotAtState,
    terminalCleanupAtState,
  };
}

/**
 * Socket disposal removes the message listener, so stale frames never reach
 * the session. These handlers remain the entry points a late callback could
 * still invoke after dispose.
 */
function sessionHandlers(session: RoomSession): {
  deliver: (frame: ServerMessage) => void;
  update: (state: ConnectionState) => void;
  emitNotice: (notice: ConnectionNotice | RoomSessionNotice) => void;
} {
  return session as unknown as {
    deliver: (frame: ServerMessage) => void;
    update: (state: ConnectionState) => void;
    emitNotice: (notice: ConnectionNotice | RoomSessionNotice) => void;
  };
}

afterEach(() => vi.useRealTimers());

test("applies the admitted snapshot before reporting ready", () => {
  const { session, sockets, store, state, connectedSnapshotAtState } =
    fixture();

  expect(state).toHaveBeenLastCalledWith("connecting");
  expect(store.getState().snapshot).toBeNull();

  sockets[0].deliver(snapshot);

  expect(store.getState().snapshot?.selfParticipantId).toBe(participantId);
  expect(state).toHaveBeenLastCalledWith("connected");
  expect(connectedSnapshotAtState).toEqual([
    expect.objectContaining({ selfParticipantId: participantId }),
  ]);
  session.dispose();
});

test("projects incremental events and emits membership notices as callbacks", () => {
  const { session, sockets, store, notice } = fixture();
  sockets[0].deliver(snapshot);

  sockets[0].deliver({
    type: "participant.joined",
    payload: {
      id: successorId,
      displayName: "Lin",
      status: "CONNECTED",
      joinedAt: 1,
      disconnectedAt: null,
    },
  });
  expect(store.getState().snapshot?.participants).toHaveLength(2);
  expect(notice).toHaveBeenCalledWith({
    type: "participant.joined",
    displayName: "Lin",
  });

  sockets[0].deliver({
    type: "participant.left",
    payload: { participantId: successorId },
  });
  expect(store.getState().snapshot?.participants).toHaveLength(1);
  expect(notice).toHaveBeenCalledWith({
    type: "participant.left",
    displayName: "Lin",
  });
  session.dispose();
});

test("projects playback, video, voice and chat frames without extra notices", () => {
  const { session, sockets, store, notice } = fixture();
  sockets[0].deliver(snapshot);
  notice.mockClear();

  sockets[0].deliver({
    type: "video.created",
    payload: {
      video,
      upload,
      playback: { status: "IDLE", positionSeconds: 0, updatedAt: 0 },
    },
  });
  expect(store.getState().snapshot?.video?.id).toBe(videoId);
  expect(store.getState().snapshot?.upload?.id).toBe(uploadId);

  sockets[0].deliver({
    type: "playback.changed",
    payload: { videoId, status: "PLAYING", positionSeconds: 4, updatedAt: 4 },
  });
  expect(store.getState().snapshot?.playback).toEqual({
    status: "PLAYING",
    positionSeconds: 4,
    updatedAt: 4,
  });

  sockets[0].deliver({
    type: "participant.playback.updated",
    payload: {
      videoId,
      participantId,
      status: "PLAYING",
      positionSeconds: 4,
      timestamp: 4,
    },
  });
  expect(store.getState().snapshot?.participantPlaybacks).toEqual([
    {
      participantId,
      status: "PLAYING",
      positionSeconds: 4,
      timestamp: 4,
    },
  ]);

  void session.sendPlayback({
    type: "playback.pause",
    payload: { videoId, positionSeconds: 0 },
  });
  sockets[0].deliver({
    type: "playback.updated",
    requestId: "request",
    payload: { videoId, status: "PAUSED", positionSeconds: 0, updatedAt: 6 },
  });
  expect(store.getState().snapshot?.playback.status).toBe("PAUSED");

  sockets[0].deliver({
    type: "upload.updated",
    payload: {
      video: { ...video, availability: "PARTIALLY_AVAILABLE" },
      upload: { ...upload, uploadedSegments: 2, updatedAt: 7 },
      playback: { status: "IDLE", positionSeconds: 0, updatedAt: 0 },
    },
  });
  expect(store.getState().snapshot?.upload?.uploadedSegments).toBe(2);

  sockets[0].deliver({
    type: "upload.interrupted",
    payload: {
      video: { ...video, availability: "PARTIALLY_AVAILABLE" },
      upload: { ...upload, status: "INTERRUPTED", updatedAt: 8 },
      playback: { status: "IDLE", positionSeconds: 0, updatedAt: 0 },
    },
  });
  expect(store.getState().snapshot?.upload?.status).toBe("INTERRUPTED");

  sockets[0].deliver({
    type: "upload.finished",
    payload: {
      video: {
        ...video,
        availability: "FULLY_AVAILABLE",
        availableDurationSeconds: 10,
      },
      upload: {
        ...upload,
        status: "COMPLETED",
        uploadedSegments: 2,
        completedAt: 9,
        updatedAt: 9,
      },
      playback: { status: "IDLE", positionSeconds: 0, updatedAt: 0 },
    },
  });
  expect(store.getState().snapshot?.upload?.status).toBe("COMPLETED");

  sockets[0].deliver({
    type: "playback.started",
    payload: {
      video: {
        ...video,
        availability: "FULLY_AVAILABLE",
        availableDurationSeconds: 10,
      },
      upload: {
        ...upload,
        status: "COMPLETED",
        uploadedSegments: 2,
        completedAt: 9,
        updatedAt: 9,
      },
      playback: { status: "PLAYING", positionSeconds: 0, updatedAt: 10 },
    },
  });
  expect(store.getState().snapshot?.playback.status).toBe("PLAYING");

  const retiredId = crypto.randomUUID();
  sockets[0].deliver({
    type: "playback.changed",
    payload: {
      videoId: retiredId,
      status: "PAUSED",
      positionSeconds: 3,
      updatedAt: 11,
    },
  });
  sockets[0].deliver({
    type: "participant.playback.updated",
    payload: {
      videoId: retiredId,
      participantId,
      status: "PAUSED",
      positionSeconds: 3,
      timestamp: 11,
    },
  });
  expect(
    store.getState().snapshot?.participantPlaybacks[0]?.positionSeconds,
  ).toBe(4);
  sockets[0].deliver({
    type: "video.discarded",
    payload: {
      videoId: retiredId,
      playback: { status: "IDLE", positionSeconds: 0, updatedAt: 11 },
    },
  });
  expect(store.getState().snapshot?.playback.status).toBe("PLAYING");
  sockets[0].deliver({
    type: "video.discarded",
    payload: {
      videoId,
      playback: { status: "IDLE", positionSeconds: 0, updatedAt: 11 },
    },
  });
  expect(store.getState().snapshot?.playback.status).toBe("IDLE");
  expect(store.getState().snapshot?.participantPlaybacks).toEqual([]);
  expect(store.getState().snapshot?.video).toBeNull();
  expect(store.getState().snapshot?.upload).toBeNull();

  sockets[0].deliver({
    type: "voice.publisher.available",
    payload: voiceSession,
  });
  expect(store.getState().snapshot?.voiceSessions).toEqual([voiceSession]);

  sockets[0].deliver({
    type: "voice.publisher.updated",
    payload: { ...voiceSession, micStatus: "UNMUTED", updatedAt: 11 },
  });
  expect(store.getState().snapshot?.voiceSessions[0]?.micStatus).toBe(
    "UNMUTED",
  );

  sockets[0].deliver({
    type: "voice.publisher.unavailable",
    payload: {
      ...voiceSession,
      publicationId: null,
      micStatus: "UNAVAILABLE",
      updatedAt: 12,
    },
  });
  expect(store.getState().snapshot?.voiceSessions).toEqual([]);

  sockets[0].deliver({
    type: "chat.sent",
    requestId: "late-ack",
    payload: chatMessage,
  });
  expect(store.getState().snapshot?.messages).toEqual([chatMessage]);

  sockets[0].deliver({
    type: "participant.connected",
    payload: { participantId },
  });
  sockets[0].deliver({
    type: "participant.disconnected",
    payload: { participantId, disconnectedAt: 13 },
  });
  expect(store.getState().snapshot?.participants[0]?.status).toBe(
    "DISCONNECTED",
  );

  expect(notice).not.toHaveBeenCalled();
  session.dispose();
});

test("omits a leave notice when the departed name is unknown", () => {
  const { session, sockets, store, notice } = fixture();
  sockets[0].deliver(snapshot);
  notice.mockClear();

  sockets[0].deliver({
    type: "participant.left",
    payload: { participantId: successorId },
  });

  expect(store.getState().snapshot?.participants).toHaveLength(1);
  expect(notice).not.toHaveBeenCalled();
  session.dispose();
});

test("transfers the host role and emits the successor name", () => {
  const { session, sockets, store, notice } = fixture();
  sockets[0].deliver(snapshot);
  sockets[0].deliver({
    type: "participant.joined",
    payload: {
      id: successorId,
      displayName: "Lin",
      status: "CONNECTED",
      joinedAt: 1,
      disconnectedAt: null,
    },
  });
  sockets[0].deliver({
    type: "host.changed",
    payload: { participantId: successorId },
  });

  expect(store.getState().snapshot?.room.hostParticipantId).toBe(successorId);
  expect(notice).toHaveBeenCalledWith({
    type: "host.changed",
    participantId: successorId,
    displayName: "Lin",
  });
  session.dispose();
});

test("announces a cleared host without a successor name", () => {
  const { session, sockets, store, notice } = fixture();
  sockets[0].deliver(snapshot);
  notice.mockClear();

  sockets[0].deliver({
    type: "host.changed",
    payload: { participantId: null },
  });

  expect(store.getState().snapshot?.room.hostParticipantId).toBeNull();
  expect(notice).toHaveBeenCalledWith({
    type: "host.changed",
    participantId: null,
    displayName: undefined,
  });
  session.dispose();
});

test("forwards connection notices without displaying them", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const { session, sockets, notice } = fixture();
    sockets[0].deliver(snapshot);
    sockets[0].deliver({
      type: "error",
      payload: { code: "FORBIDDEN", message: "Permission denied." },
    });
    expect(notice).toHaveBeenCalledWith({
      type: "server-error",
      code: "FORBIDDEN",
    });

    sockets[0].dispatchEvent(
      new MessageEvent("message", { data: '{"type":"wrong","payload":{}}' }),
    );
    expect(notice).toHaveBeenCalledWith({ type: "protocol-error" });
    session.dispose();
  } finally {
    warn.mockRestore();
    error.mockRestore();
  }
});

test("applies local playback reports and sends them on the admitted socket", () => {
  const { session, sockets, store } = fixture();
  sockets[0].deliver(snapshot);

  sockets[0].deliver({
    type: "video.created",
    payload: {
      video,
      upload,
      playback: { status: "IDLE", positionSeconds: 0, updatedAt: 0 },
    },
  });
  expect(store.getState().snapshot?.video?.id).toBe(videoId);
  expect(store.getState().snapshot?.upload?.id).toBe(uploadId);

  session.sendPlayback({
    type: "playback.position",
    payload: { videoId, status: "PLAYING", positionSeconds: 3 },
  });

  expect(store.getState().snapshot?.participantPlaybacks[0]).toMatchObject({
    participantId,
    positionSeconds: 3,
    timestamp: 0,
  });
  expect(JSON.parse(sockets[0].send.mock.calls[0]?.[0] ?? "{}")).toEqual({
    type: "playback.position",
    payload: { videoId, status: "PLAYING", positionSeconds: 3 },
  });
  session.dispose();
});

test("reconnects with the same admitted identity and replaces the snapshot", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { session, sockets, protocols, store, state } = fixture();
    sockets[0].deliver(snapshot);
    sockets[0].dispatchEvent(new Event("close"));
    expect(state).toHaveBeenLastCalledWith("reconnecting");
    expect(identityStillPresent(store)).toBe(true);

    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(2);
    expect(protocols[0]).toEqual(["room-v1", token]);
    expect(protocols[1]).toEqual(["room-v1", token]);

    if (snapshot.type !== "room.snapshot") throw new Error("Fixture drift");
    sockets[1].deliver({
      type: "room.snapshot",
      payload: {
        ...snapshot.payload,
        participants: [
          ...snapshot.payload.participants,
          {
            id: successorId,
            displayName: "Lin",
            status: "CONNECTED",
            joinedAt: 1,
            disconnectedAt: null,
          },
        ],
      },
    });
    expect(state).toHaveBeenLastCalledWith("connected");
    expect(store.getState().snapshot?.participants).toHaveLength(2);
    session.dispose();
  } finally {
    warn.mockRestore();
  }
});

test("notifies leave before clearing identity and the store", async () => {
  const {
    session,
    sockets,
    store,
    state,
    identityCleared,
    terminalCleanupAtState,
  } = fixture();
  sockets[0].deliver(snapshot);
  const pending = session.request("room.leave");
  sockets[0].deliver({ type: "room.left", requestId: "request", payload: {} });
  expect(await pending).toEqual([true, null]);
  expect(state).toHaveBeenLastCalledWith("left");
  expect(terminalCleanupAtState).toEqual([
    {
      identityClearCount: 0,
      snapshot: expect.objectContaining({ selfParticipantId: participantId }),
    },
  ]);
  expect(identityCleared).toHaveBeenCalledWith(roomId);
  expect(store.getState().snapshot).toBeNull();
});

test("disposal drops transport without clearing the stored identity", () => {
  const { session, sockets, store, identityCleared, state } = fixture();
  sockets[0].deliver(snapshot);
  session.dispose();

  expect(sockets[0].close).toHaveBeenCalledOnce();
  expect(sockets[0].send).not.toHaveBeenCalled();
  expect(identityCleared).not.toHaveBeenCalled();
  expect(store.getState().snapshot).toBeNull();
  expect(state).not.toHaveBeenCalledWith("left");
});

test("ignores stale callbacks after disposal", () => {
  const { session, sockets, store, state, notice, identityCleared } = fixture();
  sockets[0].deliver(snapshot);
  session.dispose();
  const count = state.mock.calls.length;
  const handlers = sessionHandlers(session);

  handlers.deliver(snapshot);
  handlers.deliver({
    type: "participant.joined",
    payload: {
      id: successorId,
      displayName: "Lin",
      status: "CONNECTED",
      joinedAt: 1,
      disconnectedAt: null,
    },
  });
  handlers.update("unavailable");
  handlers.emitNotice({ type: "protocol-error" });
  handlers.emitNotice({
    type: "participant.joined",
    displayName: "Lin",
  });

  expect(state).toHaveBeenCalledTimes(count);
  expect(state).not.toHaveBeenCalledWith("unavailable");
  expect(notice).not.toHaveBeenCalled();
  expect(identityCleared).not.toHaveBeenCalled();
  expect(store.getState().snapshot).toBeNull();
  expect(session.state).toBe("connected");
});

test("settles disposed commands as unavailable without sending", async () => {
  const { session, sockets, store } = fixture();
  sockets[0].deliver(snapshot);
  session.dispose();
  if (snapshot.type !== "room.snapshot") throw new Error("Fixture drift");
  store.getState().applySnapshot(snapshot.payload);
  const sendCount = sockets[0].send.mock.calls.length;

  await expect(session.request("room.leave")).resolves.toEqual([
    null,
    "UNAVAILABLE",
  ]);
  await expect(session.request("room.terminate")).resolves.toEqual([
    null,
    "UNAVAILABLE",
  ]);
  session.sendChat("Hello", "client-1");
  await expect(
    session.sendPlayback({
      type: "playback.position",
      payload: { videoId, status: "PLAYING", positionSeconds: 3 },
    }),
  ).resolves.toEqual([null, "UNAVAILABLE"]);
  await expect(
    session.sendUpload({
      type: "upload.discard",
      payload: { videoId },
    }),
  ).resolves.toEqual([null, "UNAVAILABLE"]);
  await expect(
    session.sendVoice({ type: "voice.publisher.session.create", payload: {} }),
  ).resolves.toEqual([null, "UNAVAILABLE"]);

  expect(sockets[0].send).toHaveBeenCalledTimes(sendCount);
  expect(store.getState().snapshot?.participantPlaybacks).toEqual([]);
});

test.each(["EXPIRED", "TERMINATED"] as const)(
  "keeps %s closure distinct and clears the admitted identity",
  (reason) => {
    const {
      session,
      sockets,
      store,
      terminal,
      identityCleared,
      terminalCleanupAtState,
      state,
    } = fixture();
    sockets[0].deliver(snapshot);
    sockets[0].deliver({ type: "room.closed", payload: { reason } });

    expect(terminal).toHaveBeenCalledWith(reason);
    expect(state).toHaveBeenLastCalledWith("closed");
    expect(terminalCleanupAtState).toEqual([
      {
        identityClearCount: 0,
        snapshot: expect.objectContaining({ selfParticipantId: participantId }),
      },
    ]);
    expect(identityCleared).toHaveBeenCalledWith(roomId);
    expect(store.getState().snapshot).toBeNull();
    expect(session.state).toBe("closed");
    session.dispose();
  },
);

test("clears identity when reconnect grace is exhausted", () => {
  const {
    session,
    sockets,
    store,
    state,
    identityCleared,
    terminalCleanupAtState,
  } = fixture();
  sockets[0].deliver(snapshot);
  sockets[0].dispatchEvent(new Event("close"));
  vi.advanceTimersByTime(3_000);

  expect(state).toHaveBeenLastCalledWith("unavailable");
  expect(terminalCleanupAtState).toEqual([
    {
      identityClearCount: 0,
      snapshot: expect.objectContaining({ selfParticipantId: participantId }),
    },
  ]);
  expect(identityCleared).toHaveBeenCalledWith(roomId);
  expect(store.getState().snapshot).toBeNull();
  session.dispose();
});

test("applies chat frames to the scoped store", () => {
  const { session, sockets, store } = fixture();
  sockets[0].deliver(snapshot);
  sockets[0].deliver({
    type: "chat.message",
    payload: chatMessage,
  });

  expect(store.getState().snapshot?.messages).toHaveLength(1);
  session.dispose();
});

test("sends chat through ChatService and reconciles the acknowledgement", async () => {
  const { session, sockets, store, chatNotice } = fixture();
  sockets[0].deliver(snapshot);

  session.sendChat("Hello", "client-1");
  expect(store.getState().outbox).toEqual([
    expect.objectContaining({
      clientMessageId: "client-1",
      body: "Hello",
      delivery: "PENDING",
    }),
  ]);
  expect(JSON.parse(sockets[0].send.mock.calls[0]?.[0] ?? "{}")).toEqual({
    type: "chat.send",
    requestId: "request",
    payload: { clientMessageId: "client-1", body: "Hello" },
  });

  sockets[0].deliver({
    type: "chat.sent",
    requestId: "request",
    payload: chatMessage,
  });
  await vi.waitFor(() => {
    expect(store.getState().outbox).toEqual([]);
  });
  expect(store.getState().snapshot?.messages).toEqual([chatMessage]);
  expect(chatNotice).not.toHaveBeenCalled();
  session.dispose();
});

test("retries a failed chat send with the original client message id", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { session, sockets, store, chatNotice } = fixture();
    sockets[0].deliver(snapshot);

    session.sendChat("Hello", "client-1");
    sockets[0].deliver({
      type: "error",
      requestId: "request",
      payload: { code: "UNAVAILABLE", message: "Unavailable." },
    });
    await vi.waitFor(() => {
      expect(store.getState().outbox[0]?.delivery).toBe("FAILED");
    });
    expect(chatNotice).toHaveBeenCalledWith({
      type: "send-failed",
      code: "UNAVAILABLE",
    });

    session.sendChat("Hello", "client-1");
    expect(store.getState().outbox[0]?.delivery).toBe("PENDING");
    expect(JSON.parse(sockets[0].send.mock.calls[1]?.[0] ?? "{}")).toEqual({
      type: "chat.send",
      requestId: "request",
      payload: { clientMessageId: "client-1", body: "Hello" },
    });
    session.dispose();
  } finally {
    warn.mockRestore();
  }
});

test("reconciles a late chat acknowledgement after a timed-out send", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { session, sockets, store } = fixture();
    sockets[0].deliver(snapshot);

    session.sendChat("Hello", "client-1");
    vi.advanceTimersByTime(25);
    await Promise.resolve();
    expect(store.getState().outbox[0]?.delivery).toBe("FAILED");

    sockets[0].deliver({
      type: "chat.sent",
      requestId: "request",
      payload: chatMessage,
    });
    expect(store.getState().snapshot?.messages).toEqual([chatMessage]);
    expect(store.getState().outbox).toEqual([]);

    sockets[0].deliver({
      type: "chat.sent",
      requestId: "late-ack",
      payload: chatMessage,
    });
    expect(store.getState().snapshot?.messages).toEqual([chatMessage]);
    session.dispose();
  } finally {
    warn.mockRestore();
  }
});

test("ignores a late chat completion after disposal", async () => {
  const { session, sockets, store, chatNotice } = fixture();
  sockets[0].deliver(snapshot);
  session.sendChat("Hello", "client-1");
  session.dispose();

  sockets[0].deliver({
    type: "chat.sent",
    requestId: "request",
    payload: chatMessage,
  });
  await Promise.resolve();

  expect(store.getState().snapshot).toBeNull();
  expect(store.getState().outbox).toEqual([]);
  expect(chatNotice).not.toHaveBeenCalled();
});

function identityStillPresent(
  store: ReturnType<typeof createRoomStore>,
): boolean {
  return store.getState().snapshot !== null;
}
