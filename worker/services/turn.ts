import Config, { type TurnConfig } from "../core/config";
import { z } from "zod";

export interface TurnCredentialService {
  createCredentials(ttlSeconds: number): Promise<IceServer[]>;
}

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export class TurnCredentialError extends Error {
  constructor(
    message: string,
    public readonly upstreamStatus?: number,
  ) {
    super(message);
    this.name = "TurnCredentialError";
  }
}

export class CloudflareTurnCredentials implements TurnCredentialService {
  private readonly config: TurnConfig;
  private readonly fetcher: typeof fetch;

  constructor(config: Config, fetcher: typeof fetch = fetch) {
    this.config = config.getTurnConfig();
    this.fetcher = fetcher.bind(globalThis);
  }

  public async createCredentials(ttlSeconds: number): Promise<IceServer[]> {
    if (
      !Number.isInteger(ttlSeconds) ||
      ttlSeconds < 1 ||
      ttlSeconds > 86_400
    ) {
      throw new Error("TURN credential lifetime is invalid.");
    }
    let response: Response;
    try {
      response = await this.fetcher(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${this.config.keyId}/credentials/generate-ice-servers`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.config.keySecret}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ ttl: ttlSeconds }),
        },
      );
    } catch {
      throw new TurnCredentialError("Realtime TURN request failed.");
    }
    if (!response.ok) {
      throw new TurnCredentialError(
        "Cloudflare TURN rejected the credential request.",
        response.status,
      );
    }
    let body: unknown;
    try {
      body = (await response.json()) as unknown;
    } catch {
      throw new TurnCredentialError(
        "Realtime TURN returned an invalid response.",
      );
    }
    const parsed = z
      .object({
        iceServers: z
          .array(
            z.object({
              urls: z.union([
                z.string().min(1),
                z.array(z.string().min(1)).min(1),
              ]),
              username: z.string().optional(),
              credential: z.string().optional(),
            }),
          )
          .min(1),
      })
      .safeParse(body);
    if (!parsed.success)
      throw new TurnCredentialError(
        "Realtime TURN returned an invalid response.",
      );
    return parsed.data.iceServers;
  }
}
