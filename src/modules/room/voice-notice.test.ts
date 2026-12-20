import { expect, test } from "vitest";
import { microphoneNotice, participantVoiceLabel } from "./voice-notice";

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

test("shows publishing and subscribing before a connected voice path is ready", () => {
  expect(
    participantVoiceLabel({
      status: "CONNECTED",
      local: true,
      capture: "available",
      published: false,
    }),
  ).toBe("Publishing");
  expect(
    participantVoiceLabel({
      status: "CONNECTED",
      local: true,
      capture: "unavailable",
      published: false,
    }),
  ).toBe("Mic unavailable");
  expect(
    participantVoiceLabel({
      status: "CONNECTED",
      local: false,
      publicationId: "2c309fe6-1d2a-4f0d-8a8a-8d8f6a5b4c3d",
      receiver: "SUBSCRIBING",
    }),
  ).toBe("Subscribing");
  expect(
    participantVoiceLabel({
      status: "CONNECTED",
      local: false,
      publicationId: "2c309fe6-1d2a-4f0d-8a8a-8d8f6a5b4c3d",
      receiver: "CONNECTED",
    }),
  ).toBe("Voice connected");
  expect(
    participantVoiceLabel({
      status: "CONNECTED",
      local: false,
      publicationId: "2c309fe6-1d2a-4f0d-8a8a-8d8f6a5b4c3d",
      receiver: "RECONNECTING",
    }),
  ).toBe("Voice reconnecting");
});
