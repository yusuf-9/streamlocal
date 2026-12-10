import Config, { type TurnstileConfig } from "../core/config";

export interface TurnstileVerifier {
  verify(token: string, clientIp?: string): Promise<boolean>;
}

export class CloudflareTurnstileVerifier implements TurnstileVerifier {
  private readonly config: TurnstileConfig;

  constructor(config: Config) {
    this.config = config.getTurnstileConfig();
  }

  public async verify(token: string, clientIp?: string): Promise<boolean> {
    const form = new URLSearchParams({
      secret: this.config.secretKey,
      response: token,
    });
    if (clientIp) form.set("remoteip", clientIp);

    const response = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form,
      },
    );
    if (!response.ok) return false;

    const result: unknown = await response.json();
    return (
      typeof result === "object" &&
      result !== null &&
      "success" in result &&
      result.success === true
    );
  }
}
