import { expect, test } from "vitest";
import { parseClientFrame, parseServerFrame } from "./realtime";

const frame = (type: string, payload: unknown) =>
  JSON.stringify({ type, requestId: "voice-request", payload });

test("voice signaling admits an SDP offer but rejects caller-controlled session identifiers", () => {
  const payload = { mid: "0", description: { type: "offer", sdp: "v=0\r\n" } };
  expect(parseClientFrame(frame("voice.publish", payload))).toMatchObject({
    ok: true,
  });
  expect(
    parseClientFrame(
      frame("voice.publish", { ...payload, sessionId: "other-session" }),
    ),
  ).toMatchObject({ ok: false });
  expect(
    parseClientFrame(
      frame("voice.publish", {
        ...payload,
        description: { ...payload.description, type: "answer" },
      }),
    ),
  ).toMatchObject({ ok: false });
});

test("speaking flags and permanent provider credentials are absent from voice contracts", () => {
  expect(
    parseClientFrame(
      frame("voice.status", { status: "CONNECTED", speaking: true }),
    ),
  ).toMatchObject({ ok: false });
  expect(
    parseServerFrame(
      frame("voice.turn.credentials.issued", {
        iceServers: [{ urls: "stun:example.test" }],
        secret: "permanent",
      }),
    ),
  ).toBeNull();
  expect(
    parseServerFrame(
      frame("voice.turn.credentials.issued", {
        iceServers: [{ urls: "stun:example.test" }],
      }),
    ),
  ).not.toBeNull();
});

test("receiver creation, removal and answers require a scoped attempt and reject SFU IDs", () => {
  const publicationId = crypto.randomUUID();
  const participantId = crypto.randomUUID();
  const subscriptionId = crypto.randomUUID();
  for (const [type, payload] of [
    ["voice.subscribe", { participantId, publicationId, remove: false }],
    ["voice.subscribe", { participantId, publicationId, remove: true }],
    [
      "voice.renegotiate",
      { publicationId, description: { type: "answer", sdp: "answer" } },
    ],
  ] as const) {
    expect(parseClientFrame(frame(type, payload)).ok).toBe(false);
    expect(
      parseClientFrame(frame(type, { ...payload, subscriptionId })).ok,
    ).toBe(true);
    expect(
      parseClientFrame(
        frame(type, { ...payload, subscriptionId, sessionId: "foreign" }),
      ).ok,
    ).toBe(false);
  }
});
