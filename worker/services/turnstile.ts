import Config, { type TurnstileConfig } from "../core/config";
import { z } from "zod";

const siteverifySchema = z.object({ success: z.boolean() });

export interface TurnstileVerifier {
  verify(token: string, clientIp?: string): Promise<boolean>;
}

/**
 * Signals that Siteverify did not produce a verified decision. The cause
 * stays internal and the HTTP boundary presents a generic service error.
 */
export class TurnstileUpstreamError extends Error {
  constructor(options?: ErrorOptions) {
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

    let response: Response;
    try {
      response = await this.fetcher(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: form,
          signal: AbortSignal.timeout(5_000),
        },
      );
    } catch (cause: unknown) {
      throw new TurnstileUpstreamError({ cause });
    }
    if (!response.ok) throw new TurnstileUpstreamError();

    let body: unknown;
    try {
      body = await response.json();
    } catch (cause: unknown) {
      throw new TurnstileUpstreamError({ cause });
    }
    const parsed = siteverifySchema.safeParse(body);
    if (!parsed.success) throw new TurnstileUpstreamError();
    return parsed.data.success;
  }
}
