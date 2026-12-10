import { describe, expect, it } from "vitest";
import { InMemoryRateLimitFake } from "./limits";

describe("InMemoryRateLimitFake", () => {
  it("allows the configured count and expires old attempts", async () => {
    const limiter = new InMemoryRateLimitFake();
    const policy = { name: "create", limit: 2, periodSeconds: 60 };
    expect(await limiter.check("client", policy, 0)).toBe(true);
    expect(await limiter.check("client", policy, 1_000)).toBe(true);
    expect(await limiter.check("client", policy, 2_000)).toBe(false);
    expect(await limiter.check("client", policy, 61_000)).toBe(true);
  });
});
