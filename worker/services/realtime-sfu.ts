import Config, { type RealtimeSfuConfig } from "../core/config";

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
  private readonly config: RealtimeSfuConfig;

  constructor(config: Config) {
    this.config = config.getRealtimeSfuConfig();
  }

  public async createSession(): Promise<{ sessionId: string }> {
    void this.config;
    throw new Error("Realtime SFU adapter is not configured for phase 0.");
  }

  public async exchangeSession(
    _sessionId: string,
    _description: SfuDescription,
  ): Promise<SfuDescription> {
    void _sessionId;
    void _description;
    void this.config;
    throw new Error("Realtime SFU adapter is not configured for phase 0.");
  }
}
