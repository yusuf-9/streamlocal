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
    readonly reason:
      | "timeout"
      | "limited"
      | "network"
      | "invalid"
      | "turn" = upstreamStatus === 429
      ? "limited"
      : upstreamStatus === 408 || upstreamStatus === 504
        ? "timeout"
        : "turn",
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
    const signal = AbortSignal.timeout(5_000);
    let response: Response;
    try {
      response = await this.fetcher(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(this.config.keyId)}/credentials/generate-ice-servers`,
        {
          method: "POST",
          signal,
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
        signal.aborted ||
          (cause instanceof DOMException && cause.name === "TimeoutError")
          ? "timeout"
          : cause instanceof TypeError
            ? "network"
            : "turn",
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
        signal.aborted ? "timeout" : "invalid",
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
        undefined,
        undefined,
        "invalid",
      );
    return parsed.data.iceServers;
  }
}
