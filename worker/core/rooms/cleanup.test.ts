import { expect, test } from "vitest";
import { cleanupRetryAt } from "./cleanup";

test.each([
  [0, 5_000],
  [1, 10_000],
  [5, 160_000],
  [6, 300_000],
  [2_000, 300_000],
])(
  "persists the expected retry after %i previous failures",
  (attempts, delay) => {
    expect(cleanupRetryAt(100_000, attempts)).toBe(100_000 + delay);
  },
);
