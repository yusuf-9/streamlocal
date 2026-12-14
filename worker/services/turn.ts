import Config, { type TurnConfig } from "../core/config";
import { z } from "zod";
import { iceServerSchema } from "../../src/shared/contracts/voice";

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
    options?: ErrorOptions,
  ) {
    super(message, options);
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
      ttlSeconds > 172_800
    ) {
      throw new Error("TURN credential lifetime is invalid.");
    }
    let response: Response;
    try {
      response = await this.fetcher(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(this.config.keyId)}/credentials/generate-ice-servers`,
        {
          method: "POST",
          signal: AbortSignal.timeout(5_000),
          redirect: "manual",
          headers: {
            Authorization: `Bearer ${this.config.keySecret}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ ttl: ttlSeconds }),
        },
      );
    } catch (cause: unknown) {
      throw new TurnCredentialError(
        "Realtime TURN request failed.",
        undefined,
        { cause },
      );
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
    } catch (cause: unknown) {
      throw new TurnCredentialError(
        "Realtime TURN returned an invalid response.",
        undefined,
        { cause },
      );
    }
    const parsed = z
      .object({
        iceServers: z.array(iceServerSchema.strip()).min(1),
      })
      .safeParse(body);
    if (!parsed.success)
      throw new TurnCredentialError(
        "Realtime TURN returned an invalid response.",
      );
    return parsed.data.iceServers;
  }
}
