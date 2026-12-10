import type { Env } from "../types";
import { readRealtimeSfuConfig } from "../config";

export interface SfuDescription {
  type: "offer" | "answer";
  sdp?: string;
}
export interface SfuSessionDescription {
  sessionId: string;
  sessionDescription: SfuDescription;
}

export interface RealtimeSfuService {
  createSession(): Promise<{ sessionId: string }>;
  exchangeSession(
    sessionId: string,
    description: SfuDescription,
  ): Promise<SfuDescription>;
}

export class CloudflareRealtimeSfu implements RealtimeSfuService {
  private readonly config: ReturnType<typeof readRealtimeSfuConfig>;
  constructor(env: Env) {
    this.config = readRealtimeSfuConfig(env);
  }
  async createSession(): Promise<{ sessionId: string }> {
    void this.config;
    throw new Error("Realtime SFU adapter is not configured for phase 0.");
  }
  async exchangeSession(
    _sessionId: string,
    _description: SfuDescription,
  ): Promise<SfuDescription> {
    void this.config;
    throw new Error("Realtime SFU adapter is not configured for phase 0.");
  }
}
