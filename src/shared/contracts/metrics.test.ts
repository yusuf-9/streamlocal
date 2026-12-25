import { expect, test } from "vitest";
import { metricsSchema } from "./metrics";

test("metrics are restricted to nonnegative whole totals", () => {
  const totals = { roomsCreated: 0, videosPlayed: 1, usersJoined: 2 };
  expect(metricsSchema.parse(totals)).toEqual(totals);
  for (const invalid of [
    { roomsCreated: -1 },
    { videosPlayed: 0.01 },
    { usersJoined: "5" },
    { roomId: "unexpected" },
  ])
    expect(metricsSchema.safeParse({ ...totals, ...invalid }).success).toBe(
      false,
    );
});
