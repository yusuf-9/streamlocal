import { describe, expect, it } from "vitest";
import { captureGrantsMicrophone } from "./microphone";

describe("join microphone capture", () => {
  it("reports a granted stream as available and a rejection as a listener", async () => {
    await expect(
      captureGrantsMicrophone(async () => ({
        getAudioTracks: () => [{ readyState: "live" }],
      })),
    ).resolves.toBe(true);
    await expect(
      captureGrantsMicrophone(async () => {
        throw new Error("Permission denied");
      }),
    ).resolves.toBe(false);
  });
});
