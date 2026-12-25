import { roomFailureMessage, socketDetail } from "./socket-failure";
import { afterEach, expect, test, vi } from "vitest";
import * as reporting from "@/common/services/error-reporting";
import { RoomConnection } from "./room-connection";
import type { ServerMessage } from "@/shared/contracts/realtime";

const roomId = "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41";
const participantId = "183cac1d-78fe-4d42-9871-0ddb2332812c";

class FixtureSocket extends EventTarget {
  readonly send = vi.fn<(frame: string) => void>();
  readonly close = vi.fn();
  deliver(message: ServerMessage): void {
    this.dispatchEvent(
      new MessageEvent("message", { data: JSON.stringify(message) }),
    );
  }
}

function fixture(
  randomId: () => string = () => "request",
  createSocket?: (url: string, protocols: string[]) => FixtureSocket,
) {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const sockets: FixtureSocket[] = [];
  const update = vi.fn();
  const deliver = vi.fn();
  const notice = vi.fn();
  const connection = new RoomConnection({
    origin: "https://room.invalid",
    admission: {
      roomId,
      participantId,
      token: "test.token.value",
      createdAt: 0,
      expiresAt: 90_000,
      isHost: true,
    },
    graceMs: 3_000,
    requestTimeoutMs: 25,
    clock: Date.now,
    randomId,
    later: (callback, delay) => {
      const timer = setTimeout(callback, delay);
      return () => clearTimeout(timer);
    },
    createSocket: (url, protocols) => {
      if (createSocket) return createSocket(url, protocols);
      const socket = new FixtureSocket();
      sockets.push(socket);
      return socket;
    },
    update,
    deliver,
    notice,
  });
  connection.start();
  return { connection, sockets, update, deliver, notice };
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
    participants: [],
    messages: [],
    video: null,
    upload: null,
    playback: { status: "IDLE", positionSeconds: 0, updatedAt: 0 },
    participantPlaybacks: [],
    voiceSessions: [],
  },
};

const chatMessage = {
  id: "d3bd6568-1f94-4b9f-9b8a-4f8d5f8f0f11",
  participantId,
  clientMessageId: "client-1",
  displayName: "Ada",
  body: "Hello",
  createdAt: 10,
};

afterEach(() => vi.useRealTimers());

test("keeps a stalled attempt open and retries one second after it closes", async () => {
  const { connection, sockets, update, deliver } = fixture();
  expect(await connection.request("room.leave")).toEqual([null, "UNAVAILABLE"]);
  vi.advanceTimersByTime(1_000);
  expect(sockets).toHaveLength(1);
  expect(sockets[0].close).not.toHaveBeenCalled();
  sockets[0].dispatchEvent(new Event("close"));
  expect(update).toHaveBeenLastCalledWith("reconnecting");
  vi.advanceTimersByTime(999);
  expect(sockets).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(sockets).toHaveLength(2);
  sockets[0].deliver(snapshot);
  expect(deliver).not.toHaveBeenCalled();
  sockets[1].deliver(snapshot);
  expect(update).toHaveBeenLastCalledWith("connected");
  expect(deliver).toHaveBeenCalledWith(snapshot);
  connection.dispose();
  expect(vi.getTimerCount()).toBe(0);
});

test("recognizes a matching leave acknowledgement after request timeout", async () => {
  const { connection, sockets, update } = fixture();
  sockets[0].deliver(snapshot);
  const pending = connection.request("room.leave");
  vi.advanceTimersByTime(25);
  expect(await pending).toEqual([null, "UNAVAILABLE"]);
  sockets[0].deliver({
    type: "room.left",
    requestId: "different",
    payload: {},
  });
  expect(update).toHaveBeenLastCalledWith("connected");
  sockets[0].deliver({ type: "room.left", requestId: "request", payload: {} });
  expect(update).toHaveBeenLastCalledWith("left");
});

test("rejects pending commands on loss and never replays them", async () => {
  const { connection, sockets, update } = fixture();
  sockets[0].deliver(snapshot);
  const pending = connection.request("room.leave");
  sockets[0].dispatchEvent(new Event("close"));
  expect(await pending).toEqual([null, "UNAVAILABLE"]);
  expect(update).toHaveBeenLastCalledWith("reconnecting");
  vi.advanceTimersByTime(1_000);
  sockets[1].deliver(snapshot);
  expect(sockets[1].send).not.toHaveBeenCalled();
  connection.dispose();
});

test("only the exact Left close confirms an outstanding leave", async () => {
  const { connection, sockets, update } = fixture();
  sockets[0].deliver(snapshot);
  const pending = connection.request("room.leave");
  sockets[0].dispatchEvent(
    Object.assign(new Event("close"), { code: 1000, reason: "Left" }),
  );
  expect(await pending).toEqual([true, null]);
  expect(update).toHaveBeenLastCalledWith("left");
  expect(vi.getTimerCount()).toBe(0);
});

test("exhausts grace without overlapping stalled connection attempts", () => {
  const report = vi.spyOn(reporting, "reportError");
  try {
    const { sockets, update } = fixture();
    vi.advanceTimersByTime(2_999);
    expect(sockets).toHaveLength(1);
    expect(sockets[0].close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(1);
    expect(sockets[0].close).toHaveBeenCalledOnce();
    expect(update).toHaveBeenLastCalledWith("unavailable");
    expect(report).toHaveBeenCalledExactlyOnceWith("socket", {
      name: "TimeoutError",
    });
  } finally {
    report.mockRestore();
  }
});

test("starts the first retry one second after an established connection fails", () => {
  const { sockets } = fixture();
  sockets[0].deliver(snapshot);
  vi.advanceTimersByTime(10_000);
  sockets[0].dispatchEvent(new Event("close"));
  expect(sockets).toHaveLength(1);
  vi.advanceTimersByTime(1_000);
  expect(sockets).toHaveLength(2);
});

test("an unexpected non-Error send failure settles the command and retires the socket", async () => {
  const { connection, sockets, update } = fixture();
  sockets[0].deliver(snapshot);
  sockets[0].send.mockImplementationOnce(() => {
    throw "fixture transport defect";
  });
  expect(await connection.request("room.terminate")).toEqual([
    null,
    "UNAVAILABLE",
  ]);
  expect(update).toHaveBeenLastCalledWith("unavailable");
  expect(sockets[0].close).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

test("sends chat after the first snapshot and resolves only with the acknowledgement", async () => {
  const { connection, sockets, deliver } = fixture();
  expect(await connection.sendChat("client-1", "Hello")).toEqual([
    null,
    "UNAVAILABLE",
  ]);
  sockets[0].deliver(snapshot);
  expect(sockets[0].send).not.toHaveBeenCalled();

  const pending = connection.sendChat("client-1", "Hello");
  expect(JSON.parse(sockets[0].send.mock.calls[0][0])).toEqual({
    type: "chat.send",
    requestId: "request",
    payload: { clientMessageId: "client-1", body: "Hello" },
  });
  sockets[0].deliver({
    type: "chat.sent",
    requestId: "request",
    payload: chatMessage,
  });
  expect(await pending).toEqual([chatMessage, null]);
  expect(deliver.mock.calls.some(([frame]) => frame.type === "chat.sent")).toBe(
    false,
  );
  expect(vi.getTimerCount()).toBe(0);
});

test("chat errors resolve the submission and leave the socket usable", async () => {
  const { connection, sockets } = fixture();
  sockets[0].deliver(snapshot);
  const pending = connection.sendChat("client-1", " ");
  sockets[0].deliver({
    type: "error",
    requestId: "request",
    payload: { code: "CHAT_INVALID", message: "Invalid message." },
  });
  expect(await pending).toEqual([null, "CHAT_INVALID"]);
  expect(sockets[0].close).not.toHaveBeenCalled();
});

test("a timed out chat is failed once but a late acknowledgement is still delivered", async () => {
  const { connection, sockets, deliver } = fixture();
  sockets[0].deliver(snapshot);
  const pending = connection.sendChat("client-1", "Hello");
  vi.advanceTimersByTime(25);
  expect(await pending).toEqual([null, "UNAVAILABLE"]);

  sockets[0].deliver({
    type: "chat.sent",
    requestId: "request",
    payload: chatMessage,
  });
  expect(deliver).toHaveBeenCalledWith({
    type: "chat.sent",
    requestId: "request",
    payload: chatMessage,
  });
});

test("a disconnected chat is not replayed when the next snapshot arrives", async () => {
  const { connection, sockets, deliver } = fixture();
  sockets[0].deliver(snapshot);
  const pending = connection.sendChat("client-1", "Hello");
  sockets[0].dispatchEvent(new Event("close"));
  expect(await pending).toEqual([null, "UNAVAILABLE"]);
  vi.advanceTimersByTime(1_000);
  sockets[1].deliver(snapshot);
  expect(sockets[1].send).not.toHaveBeenCalled();
  expect(deliver).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: "chat.sent" }),
  );
});

test("duplicate request ids are rejected across chat and lifecycle commands", async () => {
  const { connection, sockets } = fixture();
  sockets[0].deliver(snapshot);
  const pending = connection.sendChat("client-1", "Hello");
  expect(await connection.sendChat("client-2", "Duplicate request id")).toEqual(
    [null, "UNAVAILABLE"],
  );
  expect(await connection.request("room.leave")).toEqual([null, "UNAVAILABLE"]);
  sockets[0].deliver({
    type: "chat.sent",
    requestId: "request",
    payload: chatMessage,
  });
  expect(await pending).toEqual([chatMessage, null]);
});

test("chat and lifecycle submissions share the outstanding request budget", async () => {
  let next = 0;
  const { connection, sockets } = fixture(() => `request-${next++}`);
  sockets[0].deliver(snapshot);
  const pending = Array.from({ length: 16 }, (_, index) =>
    connection.sendChat(`client-${index}`, `Message ${index}`),
  );
  expect(await connection.sendChat("overflow", "Too many")).toEqual([
    null,
    "UNAVAILABLE",
  ]);
  expect(await connection.request("room.leave")).toEqual([null, "UNAVAILABLE"]);
  sockets[0].deliver({
    type: "chat.sent",
    requestId: "request-0",
    payload: chatMessage,
  });
  const [first] = await pending[0];
  expect(first).toEqual(chatMessage);
  connection.dispose();
  expect(await pending[15]).toEqual([null, "UNAVAILABLE"]);
});

test("surfaces an uncorrelated server error as a notice and logs its code", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { connection, sockets, notice } = fixture();
    sockets[0].deliver(snapshot);
    sockets[0].deliver({
      type: "error",
      requestId: "unknown",
      payload: { code: "FORBIDDEN", message: "Permission denied." },
    });
    expect(notice).toHaveBeenCalledWith({
      type: "server-error",
      code: "FORBIDDEN",
    });
    expect(warn).toHaveBeenCalledWith(
      "Room server reported an uncorrelated error.",
      "FORBIDDEN",
    );
    connection.dispose();
  } finally {
    warn.mockRestore();
  }
});

test("attaches support references to uncorrelated server errors", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const report = vi
    .spyOn(reporting, "reportError")
    .mockReturnValue("support-reference");
  try {
    const { connection, sockets, notice } = fixture();
    sockets[0].deliver(snapshot);
    sockets[0].deliver({
      type: "error",
      requestId: "unknown",
      payload: { code: "UNAVAILABLE", message: "Try again later." },
    });
    expect(notice).toHaveBeenLastCalledWith({
      type: "server-error",
      code: "UNAVAILABLE",
      reference: "support-reference",
    });
    expect(report).toHaveBeenCalledWith("socket", {
      code: "UNAVAILABLE",
    });
    connection.dispose();
  } finally {
    warn.mockRestore();
    report.mockRestore();
  }
});

test("attaches a reference to an uncorrelated server error without a request id", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const report = vi
    .spyOn(reporting, "reportError")
    .mockReturnValue("support-reference");
  try {
    const { connection, sockets, notice } = fixture();
    sockets[0].deliver(snapshot);
    sockets[0].deliver({
      type: "error",
      payload: { code: "UNAVAILABLE", message: "Try again later." },
    });
    expect(notice).toHaveBeenLastCalledWith({
      type: "server-error",
      code: "UNAVAILABLE",
      reference: "support-reference",
    });
    connection.dispose();
  } finally {
    warn.mockRestore();
    report.mockRestore();
  }
});

test("publishes the timeout reference when socket recovery expires", () => {
  const report = vi
    .spyOn(reporting, "reportError")
    .mockReturnValue("timeout-reference");
  try {
    const { sockets, notice } = fixture();
    vi.advanceTimersByTime(3_000);
    expect(notice).toHaveBeenLastCalledWith({
      type: "unavailable",
      reference: "timeout-reference",
    });
    expect(sockets).toHaveLength(1);
  } finally {
    report.mockRestore();
  }
});

test("publishes the failure reference when opening a socket throws", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const report = vi
    .spyOn(reporting, "reportError")
    .mockReturnValue("open-reference");
  const failure = new TypeError("private open failure");
  try {
    const { notice, update } = fixture(
      () => "request",
      () => {
        throw failure;
      },
    );
    expect(report).toHaveBeenCalledExactlyOnceWith("socket", failure);
    expect(notice).toHaveBeenLastCalledWith({
      type: "unavailable",
      reference: "open-reference",
    });
    expect(update).toHaveBeenLastCalledWith("unavailable");
  } finally {
    error.mockRestore();
    report.mockRestore();
  }
});

test("surfaces an uncorrelated server error that omits a request id", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { connection, sockets, notice } = fixture();
    sockets[0].deliver(snapshot);
    sockets[0].deliver({
      type: "error",
      payload: { code: "UNAVAILABLE", message: "Try again later." },
    });
    expect(notice).toHaveBeenCalledWith({
      type: "server-error",
      code: "UNAVAILABLE",
    });
    connection.dispose();
  } finally {
    warn.mockRestore();
  }
});

test("rejects a mismatched first snapshot as a protocol error", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { connection, sockets, notice, update } = fixture();
    if (snapshot.type !== "room.snapshot") throw new Error("Fixture drift");
    sockets[0].deliver({
      ...snapshot,
      payload: {
        ...snapshot.payload,
        selfParticipantId: "2c309fe6-1d2a-4f0d-8a8a-8d8f6a5b4c3d",
      },
    });
    expect(error).toHaveBeenCalledWith("Invalid room snapshot received.");
    expect(notice).toHaveBeenCalledWith({ type: "protocol-error" });
    expect(update).toHaveBeenLastCalledWith("reconnecting");
    connection.dispose();
  } finally {
    error.mockRestore();
    warn.mockRestore();
  }
});

test("treats a policy close as unavailable instead of retrying until grace expires", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { connection, sockets, update } = fixture();
    sockets[0].deliver(snapshot);
    sockets[0].dispatchEvent(
      Object.assign(new Event("close"), {
        code: 1008,
        reason: "Room unavailable",
      }),
    );
    expect(update).toHaveBeenLastCalledWith("unavailable");
    expect(sockets).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(warn).toHaveBeenCalledWith("Room connection was rejected.", 1008);
    connection.dispose();
  } finally {
    warn.mockRestore();
  }
});

test("logs invalid frames, notifies the UI and retries on a replacement socket", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { connection, sockets, notice, update } = fixture();
    sockets[0].deliver(snapshot);
    sockets[0].dispatchEvent(
      new MessageEvent("message", { data: '{"type":"wrong","payload":{}}' }),
    );
    expect(notice).toHaveBeenCalledWith({ type: "protocol-error" });
    expect(error).toHaveBeenCalledWith("Invalid room message received.");
    expect(update).toHaveBeenLastCalledWith("reconnecting");
    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(2);
    sockets[1].deliver(snapshot);
    expect(update).toHaveBeenLastCalledWith("connected");
    connection.dispose();
  } finally {
    error.mockRestore();
    warn.mockRestore();
  }
});

test("listens for socket errors, logs them and releases the listener on dispose", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const { connection, sockets } = fixture();
    sockets[0].deliver(snapshot);
    sockets[0].dispatchEvent(new Event("error"));
    expect(error).toHaveBeenCalledWith("Room socket error.");
    connection.dispose();
    sockets[0].dispatchEvent(new Event("error"));
    expect(error).toHaveBeenCalledTimes(1);
  } finally {
    error.mockRestore();
  }
});

test("keeps local reports uncorrelated, never replaying a lost update", async () => {
  const { connection, sockets, update } = fixture();
  const report = {
    type: "playback.position" as const,
    payload: {
      videoId: crypto.randomUUID(),
      positionSeconds: 5,
      status: "PAUSED" as const,
    },
  };
  expect(await connection.sendPlayback(report)).toEqual([null, "UNAVAILABLE"]);
  sockets[0].deliver(snapshot);
  expect(await connection.sendPlayback(report)).toEqual([true, null]);
  expect(JSON.parse(sockets[0].send.mock.calls[0][0])).toEqual(report);
  sockets[0].send.mockImplementationOnce(() => {
    throw new DOMException("closed", "InvalidStateError");
  });
  expect(await connection.sendPlayback(report)).toEqual([null, "UNAVAILABLE"]);
  expect(update).toHaveBeenLastCalledWith("reconnecting");
  vi.advanceTimersByTime(1000);
  sockets[1].deliver(snapshot);
  expect(sockets[1].send).not.toHaveBeenCalled();
  const diagnostic = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    sockets[1].send.mockImplementationOnce(() => {
      throw "sensitive detail";
    });
    expect(await connection.sendPlayback(report)).toEqual([
      null,
      "UNAVAILABLE",
    ]);
    expect(diagnostic).toHaveBeenCalledWith("Playback report failed.");
  } finally {
    diagnostic.mockRestore();
    connection.dispose();
  }
});

test("retains the safe voice explanation only on its own request", async () => {
  const { connection, sockets } = fixture();
  sockets[0].deliver(snapshot);
  const message = "The voice service took too long to respond. Try again.";
  for (const detail of [message, "secret path"]) {
    const pending = connection.sendVoice({
      type: "voice.turn.credentials",
      payload: {},
    });
    sockets[0].deliver({
      type: "error",
      requestId: "request",
      payload: { code: "UNAVAILABLE", message: detail },
    });
    const result = await pending;
    expect(result).toEqual([null, "UNAVAILABLE"]);
    expect(socketDetail(result)).toBe(detail === message ? message : undefined);
  }
});
test("distinguishes lost connections from requests expiring without a reply", async () => {
  const { connection, sockets } = fixture();
  expect(socketDetail(await connection.request("room.leave"))).toMatch(
    /not connected/,
  );
  sockets[0].deliver(snapshot);
  const pending = connection.request("room.leave");
  vi.advanceTimersByTime(26);
  expect(socketDetail(await pending)).toMatch(/timed out/);
});

test("missing room explanations still identify the operation and preserve domain errors", () => {
  expect(roomFailureMessage("UNAVAILABLE", undefined, "playback")).toBe(
    "The room could not update playback.",
  );
  expect(roomFailureMessage("FORBIDDEN", undefined, "upload")).toBe(
    "You do not have permission to do this.",
  );
});

test("socket retries only produce a report when the recovery deadline expires", () => {
  const report = vi.spyOn(reporting, "reportError");
  try {
    const { sockets } = fixture();
    sockets[0].deliver(snapshot);
    sockets[0].dispatchEvent(new Event("close"));
    vi.advanceTimersByTime(1_000);
    sockets[1].deliver(snapshot);
    expect(report).not.toHaveBeenCalled();
    sockets[1].dispatchEvent(new Event("close"));
    vi.advanceTimersByTime(3_000);
    expect(report).toHaveBeenCalledExactlyOnceWith("socket", {
      name: "TimeoutError",
    });
  } finally {
    report.mockRestore();
  }
});
