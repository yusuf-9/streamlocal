import Config, { type TurnstileConfig } from "../core/config";
import { z } from "zod";

const siteverifySchema = z.object({
  success: z.boolean(),
  "error-codes": z.array(z.string()).optional(),
});

/**
 * A rejected one-use challenge requires another attempt. No provider
 * response data crosses the HTTP boundary.
 */
export class ExpiredChallengeError extends Error {
  override name = "ExpiredChallengeError";
}

export interface TurnstileVerifier {
  verify(token: string, clientIp?: string): Promise<boolean>;
}

/**
 * Signals that Siteverify did not produce a verified decision. The cause
 * stays internal and the HTTP boundary selects a safe explanation.
 */
export class TurnstileUpstreamError extends Error {
  constructor(
    readonly reason:
      | "verification"
      | "verificationTimeout"
      | "verificationNetwork"
      | "verificationResponse"
      | "verificationRejected"
      | "verificationLimited",
    options?: ErrorOptions,
  ) {
    super("The security check is temporarily unavailable.", options);
    this.name = "TurnstileUpstreamError";
  }
}

/**
 * Verifies a single challenge through Siteverify. A bounded request avoids
 * leaving an admission pending indefinitely when the provider is unavailable.
 */
export class CloudflareTurnstileVerifier implements TurnstileVerifier {
  private readonly config: TurnstileConfig;
  private readonly fetcher: typeof fetch;

  constructor(config: Config, fetcher: typeof fetch = fetch) {
    this.config = config.getTurnstileConfig();
    this.fetcher = fetcher.bind(globalThis);
  }

  public async verify(token: string, clientIp?: string): Promise<boolean> {
    const form = new URLSearchParams({
      secret: this.config.secretKey,
      response: token,
    });
    if (clientIp) form.set("remoteip", clientIp);

    const signal = AbortSignal.timeout(5_000);
    let response: Response;
    try {
      response = await this.fetcher(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: form,
          signal,
        },
      );
    } catch (cause: unknown) {
      throw new TurnstileUpstreamError(
        signal.aborted ||
          (cause instanceof DOMException && cause.name === "TimeoutError")
          ? "verificationTimeout"
          : cause instanceof TypeError
            ? "verificationNetwork"
            : "verification",
        { cause },
      );
    }
    if (!response.ok) {
      switch (response.status) {
        case 408:
        case 504:
          throw new TurnstileUpstreamError("verificationTimeout");
        case 429:
          throw new TurnstileUpstreamError("verificationLimited");
        default:
          throw new TurnstileUpstreamError("verificationRejected");
      }
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch (cause: unknown) {
      throw new TurnstileUpstreamError(
        signal.aborted ? "verificationTimeout" : "verificationResponse",
        { cause },
      );
    }
    const parsed = siteverifySchema.safeParse(body);
    if (!parsed.success)
      throw new TurnstileUpstreamError("verificationResponse");
    if (parsed.data.success) return true;
    const codes = parsed.data["error-codes"] ?? [];
    if (
      codes.some((code) =>
        [
          "internal-error",
          "invalid-input-secret",
          "missing-input-secret",
          "bad-request",
        ].includes(code),
      )
    )
      throw new TurnstileUpstreamError("verificationRejected");
    if (codes.includes("timeout-or-duplicate"))
      throw new ExpiredChallengeError();
    return false;
  }
}
