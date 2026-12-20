import { expect, test } from "vitest";
import { parseClientFrame, parseServerFrame } from "./realtime";

const frame = (type: string, payload: unknown) =>
  JSON.stringify({ type, requestId: "voice-request", payload });

test("voice signaling admits an SDP offer but rejects caller-controlled session identifiers", () => {
  const payload = {
    publicationId: crypto.randomUUID(),
    mid: "0",
    description: { type: "offer", sdp: "v=0\r\n" },
  };
  expect(
    parseClientFrame(frame("voice.publisher.offer", payload)),
  ).toMatchObject({
    ok: true,
  });
  expect(
    parseClientFrame(
      frame("voice.publisher.offer", {
        ...payload,
        sessionId: "other-session",
      }),
    ),
  ).toMatchObject({ ok: false });
  expect(
    parseClientFrame(
      frame("voice.publisher.offer", {
        ...payload,
        description: { ...payload.description, type: "answer" },
      }),
    ),
  ).toMatchObject({ ok: false });
});

test("speaking flags and permanent provider credentials are absent from voice contracts", () => {
  expect(
    parseClientFrame(
      frame("voice.publisher.connected", {
        publicationId: crypto.randomUUID(),
        speaking: true,
      }),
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

test("publisher readiness and each receiver mutation require the current attempt", () => {
  const publicationId = crypto.randomUUID();
  const subscriptionId = crypto.randomUUID();
  expect(
    parseClientFrame(frame("voice.publisher.connected", { publicationId })).ok,
  ).toBe(true);
  expect(parseClientFrame(frame("voice.publisher.connected", {})).ok).toBe(
    false,
  );
  expect(
    parseClientFrame(
      frame("voice.subscriber.session.create", {
        participantId: crypto.randomUUID(),
        publicationId,
      }),
    ).ok,
  ).toBe(true);
  for (const type of [
    "voice.subscriber.offer.request",
    "voice.subscriber.answer",
    "voice.subscriber.connected",
    "voice.subscriber.session.close",
  ]) {
    const payload = type.endsWith("answer")
      ? { publicationId, description: { type: "answer", sdp: "answer" } }
      : { publicationId };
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
