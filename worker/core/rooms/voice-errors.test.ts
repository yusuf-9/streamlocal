import { afterEach, expect, test, vi } from "vitest";
import { VOICE_FAILURE_MESSAGES } from "../../../src/shared/contracts/voice";
import { SfuRequestError } from "../../services/realtime-sfu";
import { TurnCredentialError } from "../../services/turn";
import { reportVoiceFailure } from "./voice-errors";

afterEach(() => {
  vi.restoreAllMocks();
});

test.each([
  [
    new SfuRequestError("private", 406, "upstream", {
      providerCode: "invalid_session_description",
    }),
    "description",
  ],
  [new SfuRequestError("private", 425), "notReady"],
  [new SfuRequestError("private", 410), "expired"],
  [
    new SfuRequestError("private", 503, "upstream", {
      providerCode: "transport_unavailable_error",
    }),
    "transport",
  ],
  [
    new SfuRequestError("private", undefined, "upstream", {
      failure: "timeout",
    }),
    "timeout",
  ],
  [
    new SfuRequestError("private", 200, "upstream", {
      failure: "invalid-response",
      validationField: "tracks",
    }),
    "invalid",
  ],
  [
    new SfuRequestError("private", 200, "upstream", {
      failure: "track-rejected",
      providerCode: "private",
    }),
    "rejected",
  ],
  [new TurnCredentialError("private", 403), "turn"],
  [new TurnCredentialError("private", 429), "limited"],
  [new TurnCredentialError("private", 504), "timeout"],
  [new Error("private"), "internal"],
] as const)("reports safe voice failure %#", (error, key) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const message = reportVoiceFailure(
    {
      type: "voice.publisher.session.create",
      requestId: "private",
      payload: {},
    },
    123,
    { error },
  );
  expect(message).toEqual(expect.any(String));
  expect(message).toBe(VOICE_FAILURE_MESSAGES[key]);
  expect(log).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      durationMs: 123,
      command: "voice.publisher.session.create",
    }),
  );
  expect(JSON.stringify(log.mock.calls)).not.toContain("private");
});
