import { describe, expect, it } from "vitest";
import { parseProtocolMessage } from "./protocol";

describe("WebSocket protocol boundary", () => {
  it("rejects malformed JSON", () => {
    expect(parseProtocolMessage("{")).toMatchObject({
      ok: false,
      code: "INVALID_MESSAGE",
    });
  });

  it("rejects unsupported protocol versions", () => {
    expect(
      parseProtocolMessage('{"version":99,"type":"room:resume"}'),
    ).toMatchObject({
      ok: false,
      code: "PROTOCOL_VERSION",
    });
  });

  it("accepts a version 1 message envelope", () => {
    expect(parseProtocolMessage('{"version":1,"type":"room:resume"}')).toEqual({
      ok: true,
      message: { version: 1, type: "room:resume" },
    });
  });

  it("validates microphone mute state as a room event", () => {
    expect(
      parseProtocolMessage('{"version":1,"type":"audio:mute","muted":true}'),
    ).toMatchObject({
      ok: true,
      message: { type: "audio:mute", muted: true },
    });
    expect(
      parseProtocolMessage('{"version":1,"type":"audio:mute","muted":"yes"}'),
    ).toMatchObject({ ok: false, code: "INVALID_MESSAGE" });
  });

  it("rejects unknown room events and unsupported fields", () => {
    expect(
      parseProtocolMessage('{"version":1,"type":"room:delete"}'),
    ).toMatchObject({ ok: false, code: "INVALID_MESSAGE" });
    expect(
      parseProtocolMessage(
        '{"version":1,"type":"room:resume","participantId":"someone-else"}',
      ),
    ).toMatchObject({ ok: false, code: "INVALID_MESSAGE" });
  });
});
