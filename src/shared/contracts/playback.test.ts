import { expect, it } from "vitest";
import { parseClientFrame } from "./realtime";
it("keeps participant reports uncorrelated, unversioned and identity free", () => {
  const report = {
    type: "playback.position",
    payload: {
      videoId: crypto.randomUUID(),
      positionSeconds: 1,
      status: "BUFFERING",
    },
  };
  const valid = (frame: unknown) => parseClientFrame(JSON.stringify(frame)).ok;
  expect(valid(report)).toBe(true);
  for (const extra of [
    { videoId: undefined },
    { version: 1 },
    { participantId: crypto.randomUUID() },
    { timestamp: 12 },
    { positionSeconds: -1 },
  ])
    expect(valid({ ...report, payload: { ...report.payload, ...extra } })).toBe(
      false,
    );
  expect(valid({ ...report, requestId: "report" })).toBe(false);
  expect(
    valid({
      type: "seek",
      requestId: "legacy",
      payload: { positionSeconds: 1 },
    }),
  ).toBe(false);
});
