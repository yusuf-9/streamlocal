import { expect, test } from "vitest";
import { admissionRequestSchema, httpErrorSchema } from "./http";
import { parseClientFrame, serverMessageSchema } from "./realtime";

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
