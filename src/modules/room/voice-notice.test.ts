import { expect, test } from "vitest";
import { microphoneNotice } from "./voice-notice";

test("explains capture failures and preserves listen-only expectations", () => {
  expect(microphoneNotice("denied")).toContain("Microphone access was denied");
  expect(microphoneNotice("denied")).toContain("You can listen to others");
  expect(microphoneNotice("missing")).toContain("No microphone was found");
  expect(microphoneNotice("in-use")).toContain("in use or unavailable");
  expect(microphoneNotice("disconnected")).toContain(
    "Your microphone was disconnected",
  );
  expect(microphoneNotice("unavailable")).toBe(
    "Microphone is unavailable. You can listen to others, but they cannot hear you.",
  );
  expect(microphoneNotice(null)).toBe(microphoneNotice("unavailable"));
});
