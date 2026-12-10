import type { Env } from "../types";
import { readTurnConfig } from "../config";

export interface TurnCredentialService {
  createCredentials(ttlSeconds: number): Promise<IceServer[]>;
}

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export class CloudflareTurnCredentials implements TurnCredentialService {
  private readonly config: ReturnType<typeof readTurnConfig>;
  constructor(env: Env) {
    this.config = readTurnConfig(env);
  }
  async createCredentials(_ttlSeconds: number): Promise<IceServer[]> {
    void this.config;
    throw new Error("Realtime TURN adapter is not configured for phase 0.");
  }
}
