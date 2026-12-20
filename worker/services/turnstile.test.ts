import { describe, expect, it } from "vitest";
import Config from "../core/config";
import {
  CloudflareTurnstileVerifier,
  TurnstileUpstreamError,
} from "./turnstile";

const config = new Config({
  APP_ENV: "development",
  JWT_SECRET: "test-jwt-secret-that-is-long-enough-for-validation",
  TURNSTILE_SECRET_KEY: "turnstile-secret",
});

describe("Cloudflare Turnstile verifier", () => {
  it("returns false when siteverify rejects the token", async () => {
    const verifier = new CloudflareTurnstileVerifier(config, async () =>
      Response.json({ success: false }),
    );
    await expect(verifier.verify("token")).resolves.toBe(false);
  });

  it("throws an upstream error when siteverify responds with HTTP 500", async () => {
    const verifier = new CloudflareTurnstileVerifier(
      config,
      async () => new Response("secret details", { status: 500 }),
    );
    const error = await verifier.verify("token").then(
      () => {
        throw new Error("Expected siteverify to fail.");
      },
      (cause: unknown) => cause,
    );
    expect(error).toBeInstanceOf(TurnstileUpstreamError);
    expect(error).not.toBe(false);
    expect(String(error)).not.toContain("secret details");
  });

  it("throws an upstream error when siteverify returns a body that is not a challenge result", async () => {
    const verifier = new CloudflareTurnstileVerifier(config, async () =>
      Response.json({ unexpected: true }),
    );
    await expect(verifier.verify("token")).rejects.toBeInstanceOf(
      TurnstileUpstreamError,
    );
  });
});

it("preserves a non-Error provider rejection inside the translated failure", async () => {
  const cause = { provider: "fixture refused the request" };
  const verifier = new CloudflareTurnstileVerifier(config, async () => {
    throw cause;
  });
  await expect(verifier.verify("token")).rejects.toMatchObject({
    name: "TurnstileUpstreamError",
    cause,
  });
});

it.each([
  [new DOMException("private", "TimeoutError"), "verificationTimeout"],
  [new TypeError("private"), "verificationNetwork"],
  ["private", "verification"],
])(
  "distinguishes verification failures without forwarding raw details (%#)",
  async (cause, reason) => {
    const verifier = new CloudflareTurnstileVerifier(config, async () => {
      throw cause;
    });
    await expect(verifier.verify("token")).rejects.toMatchObject({
      cause,
      reason,
    });
  },
);

it.each([
  [429, "verificationLimited"],
  [504, "verificationTimeout"],
  [503, "verificationRejected"],
])("classifies Siteverify HTTP %i", async (status, reason) => {
  const verifier = new CloudflareTurnstileVerifier(
    config,
    async () => new Response("private", { status }),
  );
  await expect(verifier.verify("token")).rejects.toMatchObject({ reason });
});

it("identifies challenges that have expired or already been used", async () => {
  const verifier = new CloudflareTurnstileVerifier(config, async () =>
    Response.json({ success: false, "error-codes": ["timeout-or-duplicate"] }),
  );
  await expect(verifier.verify("token")).rejects.toMatchObject({
    name: "ExpiredChallengeError",
  });
});

it.each([
  "internal-error",
  "invalid-input-secret",
  "missing-input-secret",
  "bad-request",
])("treats %s as a verification service failure", async (code) => {
  const verifier = new CloudflareTurnstileVerifier(config, async () =>
    Response.json({ success: false, "error-codes": [code] }),
  );
  await expect(verifier.verify("token")).rejects.toMatchObject({
    reason: "verificationRejected",
  });
});
