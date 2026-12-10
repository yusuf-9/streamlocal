import Config, { type TurnstileConfig } from "../core/config";
import { z } from "zod";

const siteverifySchema = z.object({ success: z.boolean() });

export interface TurnstileVerifier {
  verify(token: string, clientIp?: string): Promise<boolean>;
}

/** Siteverify was unreachable, non-200, or did not return a challenge result. */
export class TurnstileUpstreamError extends Error {
  constructor(message = "The security check is temporarily unavailable.") {
    super(message);
    this.name = "TurnstileUpstreamError";
  }
}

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
        },
      );
    } catch {
      throw new TurnstileUpstreamError();
    }
    if (!response.ok) throw new TurnstileUpstreamError();

    let body: unknown;
    try {
      body = (await response.json()) as unknown;
    } catch {
      throw new TurnstileUpstreamError();
    }
    const parsed = siteverifySchema.safeParse(body);
    if (!parsed.success) throw new TurnstileUpstreamError();
    return parsed.data.success;
  }
}
