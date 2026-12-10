import { describe, expect, it } from "vitest";
import type { Participant } from "@/shared/rest";
import { personStatusLabel } from "./person-status";

const person: Participant = {
  id: "11111111-1111-4111-8111-111111111111",
  displayName: "Ada",
  role: "host",
  presence: "active",
  microphoneAvailable: true,
  microphoneMuted: false,
  isSpeaking: false,
  audioSessionId: null,
};

describe("person status label", () => {
  it("combines role with speaking, mute, listening, and reconnecting", () => {
    expect(personStatusLabel({ ...person, isSpeaking: true })).toBe(
      "Host · Speaking",
    );
    expect(personStatusLabel({ ...person, microphoneMuted: true })).toBe(
      "Host · Muted",
    );
    expect(personStatusLabel({ ...person, presence: "reconnecting" })).toBe(
      "Host · Reconnecting",
    );
    expect(
      personStatusLabel({
        ...person,
        role: "viewer",
        microphoneAvailable: false,
      }),
    ).toBe("Guest · Listening");
  });
});
