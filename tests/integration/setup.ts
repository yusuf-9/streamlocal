import { afterAll, beforeAll, vi } from "vitest";

beforeAll(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.reject(
        new Error("Unexpected outbound request in integration test"),
      ),
    ),
  );
});
afterAll(() => vi.unstubAllGlobals());
