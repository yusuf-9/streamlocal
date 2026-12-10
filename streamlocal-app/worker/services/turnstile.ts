import { readTurnstileConfig } from "../config";
import type { Env } from "../types";

export interface TurnstileVerifier {
  verify(token: string, clientIp?: string): Promise<boolean>;
}

export interface TurnstileConfig {
  secretKey: string;
}

export class CloudflareTurnstileVerifier implements TurnstileVerifier {
  private readonly config: TurnstileConfig;
  constructor(env: Env) {
    this.config = readTurnstileConfig(env);
  }
  async verify(_token: string, _clientIp?: string): Promise<boolean> {
    void this.config;
    throw new Error("Turnstile verification is activated with room creation.");
  }
}
