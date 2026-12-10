import Config, { type TurnstileConfig } from "../config";

export interface TurnstileVerifier {
  verify(token: string, clientIp?: string): Promise<boolean>;
}

export class CloudflareTurnstileVerifier implements TurnstileVerifier {
  private readonly config: TurnstileConfig;

  constructor(config: Config) {
    this.config = config.getTurnstileConfig();
  }
  async verify(_token: string, _clientIp?: string): Promise<boolean> {
    void _token;
    void _clientIp;
    void this.config;
    throw new Error("Turnstile verification is activated with room creation.");
  }
}
