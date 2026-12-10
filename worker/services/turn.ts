import Config, { type TurnConfig } from "../core/config";

export interface TurnCredentialService {
  createCredentials(ttlSeconds: number): Promise<IceServer[]>;
}

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export class CloudflareTurnCredentials implements TurnCredentialService {
  private readonly config: TurnConfig;

  constructor(config: Config) {
    this.config = config.getTurnConfig();
  }

  public async createCredentials(_ttlSeconds: number): Promise<IceServer[]> {
    void _ttlSeconds;
    void this.config;
    throw new Error("Realtime TURN adapter is not configured for phase 0.");
  }
}
