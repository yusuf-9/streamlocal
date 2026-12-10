import { describe, expect, it } from "vitest";
import { publishedMicrophoneMuted } from "./use-audio-conference";

describe("published microphone mute", () => {
  it("applies the snapshot mute and does not treat a missing flag as muted", () => {
    expect(publishedMicrophoneMuted(true)).toBe(true);
    expect(publishedMicrophoneMuted(false)).toBe(false);
    expect(publishedMicrophoneMuted(undefined)).toBe(false);
    expect(publishedMicrophoneMuted(null)).toBe(false);
  });
});
