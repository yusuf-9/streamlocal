import { expect, test } from "vitest";
import { admissionRequestSchema, httpErrorSchema } from "./http";
import {
  CHAT_FRAME_MAX_BYTES,
  LIFECYCLE_FRAME_MAX_BYTES,
  parseClientFrame,
  parseServerFrame,
  serverMessageSchema,
} from "./realtime";

const roomId = "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41";
const participantId = "183cac1d-78fe-4d42-9871-0ddb2332812c";
const messageId = "d3bd6568-1f94-4b9f-9b8a-4f8d5f8f0f11";

const chatMessage = {
  id: messageId,
  participantId,
  clientMessageId: "client-1",
  displayName: "Ada",
  body: "Hello\nhttps://example.com",
  createdAt: 1_000,
};

test("admission validates strict trimmed Unicode names by code point", () => {
  const input = {
    displayName: "  " + "🙂".repeat(30) + " ",
    turnstileToken: "challenge",
  };
  expect(admissionRequestSchema.parse(input).displayName).toHaveLength(60);
  expect(
    admissionRequestSchema.safeParse({ ...input, displayName: "🙂".repeat(31) })
      .success,
  ).toBe(false);
  expect(
    admissionRequestSchema.safeParse({ ...input, participantId: "caller-id" })
      .success,
  ).toBe(false);
});

test("room requests and errors have the approved envelope and preserve valid request ids", () => {
  expect(
    parseClientFrame(
      JSON.stringify({ type: "room.leave", requestId: "1", payload: {} }),
    ),
  ).toEqual({
    ok: true,
    message: { type: "room.leave", requestId: "1", payload: {} },
  });
  for (const message of [
    { type: "room:leave", requestId: "1", payload: {} },
    { type: "room.leave", requestId: "1", payload: { participantId: "other" } },
  ]) {
    expect(parseClientFrame(JSON.stringify(message))).toEqual({
      ok: false,
      requestId: "1",
    });
  }
  expect(parseClientFrame(" ".repeat(4097))).toEqual({ ok: false });
  expect(parseClientFrame(new ArrayBuffer(0))).toEqual({ ok: false });
  expect(parseClientFrame("{")).toEqual({ ok: false });
  expect(
    serverMessageSchema.safeParse({
      type: "error",
      requestId: "1",
      payload: { code: "INVALID_INPUT", message: "Invalid request." },
    }).success,
  ).toBe(true);
  expect(
    httpErrorSchema.safeParse({
      error: { code: "INVALID_INPUT", message: "Invalid request." },
    }).success,
  ).toBe(false);
});

test("chat submissions accept unicode and multiline bodies but reject unknown identity fields", () => {
  const body = "  🙂 ".repeat(500) + "\nsecond line";
  const frame = {
    type: "chat.send",
    requestId: "chat-1",
    payload: { clientMessageId: "client-1", body },
  };
  expect(parseClientFrame(JSON.stringify(frame))).toEqual({
    ok: true,
    message: frame,
  });
  for (const payload of [
    { clientMessageId: "", body: "hello" },
    { clientMessageId: "client-1", body: "" },
    { clientMessageId: "client-1", body: "hello", participantId },
    { clientMessageId: "client-1", body: "hello", createdAt: 0 },
  ]) {
    expect(
      parseClientFrame(
        JSON.stringify({ type: "chat.send", requestId: "chat-1", payload }),
      ),
    ).toEqual({ ok: false, requestId: "chat-1" });
  }
});

test("chat frames admit the configured body budget while lifecycle frames keep the M1 bound", () => {
  const chat = {
    type: "chat.send",
    requestId: "chat",
    payload: {
      clientMessageId: "client-1",
      body: "🙂".repeat(2_000),
    },
  };
  const chatFrame = JSON.stringify(chat);
  expect(new TextEncoder().encode(chatFrame).byteLength).toBeGreaterThan(
    LIFECYCLE_FRAME_MAX_BYTES,
  );
  expect(new TextEncoder().encode(chatFrame).byteLength).toBeLessThan(
    CHAT_FRAME_MAX_BYTES,
  );
  expect(parseClientFrame(chatFrame)).toEqual({ ok: true, message: chat });

  const lifecycle = JSON.stringify({
    type: "room.leave",
    requestId: "leave",
    payload: {},
  }).padEnd(LIFECYCLE_FRAME_MAX_BYTES + 1);
  expect(parseClientFrame(lifecycle)).toEqual({
    ok: false,
    requestId: "leave",
  });
  expect(parseClientFrame(" ".repeat(CHAT_FRAME_MAX_BYTES + 1))).toEqual({
    ok: false,
  });
});

test("server chat frames validate the authoritative persisted shape", () => {
  expect(
    parseServerFrame(
      JSON.stringify({
        type: "chat.sent",
        requestId: "chat-1",
        payload: chatMessage,
      }),
    ),
  ).toEqual({
    type: "chat.sent",
    requestId: "chat-1",
    payload: chatMessage,
  });
  expect(
    parseServerFrame(
      JSON.stringify({ type: "chat.message", payload: chatMessage }),
    ),
  ).toEqual({ type: "chat.message", payload: chatMessage });
  expect(
    parseServerFrame(
      JSON.stringify({
        type: "chat.message",
        payload: { ...chatMessage, participantId: "caller-id" },
      }),
    ),
  ).toBeNull();
  expect(
    parseServerFrame(
      JSON.stringify({
        type: "chat.message",
        payload: { ...chatMessage, body: "broken \ud800" },
      }),
    ),
  ).toBeNull();
  expect(
    parseServerFrame(
      JSON.stringify({
        type: "chat.message",
        payload: { ...chatMessage, roomId },
      }),
    ),
  ).toBeNull();
});
