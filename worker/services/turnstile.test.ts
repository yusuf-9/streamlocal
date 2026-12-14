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
