import Config, { type RealtimeSfuConfig } from "../core/config";
import CustomError from "../utility-types/error";
import { z } from "zod";

export class SfuRequestError extends Error {
  constructor(
    message: string,
    public readonly upstreamStatus?: number,
    public readonly reason: "upstream" | "invalid-batch" = "upstream",
  ) {
    super(message);
    this.name = "SfuRequestError";
  }
}

/** Maps an SFU adapter failure to a coded error before it crosses Durable Object RPC. */
export function sfuFailure(error: unknown): CustomError {
  if (error instanceof SfuRequestError && error.reason === "invalid-batch") {
    return new CustomError(
      400,
      "INVALID_REQUEST",
      "Audio track batch is invalid.",
    );
  }
  const status =
    error instanceof SfuRequestError ? error.upstreamStatus : undefined;
  return new CustomError(
    502,
    "SFU_UNAVAILABLE",
    status
      ? `Realtime SFU request failed (HTTP ${status}).`
      : "Realtime voice is temporarily unavailable.",
  );
}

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
  publishTracks(
    sessionId: string,
    description: SfuDescription,
    tracks: Array<{ mid: string; trackName: string }>,
  ): Promise<SfuDescription>;
  subscribeTracks(
    sessionId: string,
    publications: Array<{ sessionId: string; trackName: string }>,
  ): Promise<{
    sessionDescription: SfuDescription;
    tracks: Array<{ sessionId: string; trackName: string; mid: string }>;
  }>;
  renegotiate(sessionId: string, description: SfuDescription): Promise<void>;
}

export class CloudflareRealtimeSfu implements RealtimeSfuService {
  private readonly config: RealtimeSfuConfig;
  private readonly fetcher: typeof fetch;

  constructor(config: Config, fetcher: typeof fetch = fetch) {
    this.config = config.getRealtimeSfuConfig();
    this.fetcher = fetcher.bind(globalThis);
  }

  public async createSession(): Promise<{ sessionId: string }> {
    const response = await this.request(
      `/apps/${encodeURIComponent(this.config.appId)}/sessions/new`,
      { method: "POST" },
    );
    const parsed = z
      .object({ sessionId: z.string().min(1) })
      .safeParse(response);
    if (!parsed.success)
      throw new Error("Realtime SFU returned an invalid session response.");
    return parsed.data;
  }

  public async publishTracks(
    sessionId: string,
    description: SfuDescription,
    tracks: Array<{ mid: string; trackName: string }>,
  ): Promise<SfuDescription> {
    if (tracks.length < 1 || tracks.length > 64) {
      throw new SfuRequestError(
        "Realtime SFU track batch is invalid.",
        undefined,
        "invalid-batch",
      );
    }
    const response = await this.request(
      `/apps/${encodeURIComponent(this.config.appId)}/sessions/${encodeURIComponent(sessionId)}/tracks/new`,
      {
        method: "POST",
        body: JSON.stringify({
          sessionDescription: description,
          tracks: tracks.map((track) => ({ location: "local", ...track })),
        }),
      },
    );
    const parsed = z
      .object({
        sessionDescription: z.object({
          type: z.enum(["offer", "answer"]),
          sdp: z.string().optional(),
        }),
      })
      .safeParse(response);
    if (!parsed.success)
      throw new Error("Realtime SFU returned an invalid session description.");
    return parsed.data.sessionDescription;
  }

  public async subscribeTracks(
    sessionId: string,
    publications: Array<{ sessionId: string; trackName: string }>,
  ) {
    if (publications.length < 1 || publications.length > 64) {
      throw new SfuRequestError(
        "Realtime SFU track batch is invalid.",
        undefined,
        "invalid-batch",
      );
    }
    const response = await this.request(
      `/apps/${encodeURIComponent(this.config.appId)}/sessions/${encodeURIComponent(sessionId)}/tracks/new`,
      {
        method: "POST",
        body: JSON.stringify({
          tracks: publications.map((track) => ({
            location: "remote",
            ...track,
          })),
        }),
      },
    );
    const parsed = z
      .object({
        sessionDescription: z.object({
          type: z.enum(["offer", "answer"]),
          sdp: z.string().optional(),
        }),
        tracks: z.array(
          z
            .object({
              sessionId: z.string(),
              trackName: z.string(),
              mid: z.string(),
            })
            .passthrough(),
        ),
      })
      .safeParse(response);
    if (!parsed.success)
      throw new Error(
        "Realtime SFU returned an invalid subscription response.",
      );
    return parsed.data;
  }

  public async renegotiate(
    sessionId: string,
    description: SfuDescription,
  ): Promise<void> {
    await this.request(
      `/apps/${encodeURIComponent(this.config.appId)}/sessions/${encodeURIComponent(sessionId)}/renegotiate`,
      {
        method: "PUT",
        body: JSON.stringify({ sessionDescription: description }),
      },
    );
  }

  private async request(path: string, init: RequestInit): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetcher(
        `https://rtc.live.cloudflare.com/v1${path}`,
        {
          ...init,
          headers: {
            Authorization: `Bearer ${this.config.appSecret}`,
            "Content-Type": "application/json",
          },
        },
      );
    } catch (error) {
      if (error instanceof SfuRequestError) throw error;
      throw new SfuRequestError("Realtime SFU request failed.");
    }
    if (!response.ok) {
      throw new SfuRequestError(
        `Realtime SFU request failed (HTTP ${response.status}).`,
        response.status,
      );
    }
    try {
      return (await response.json()) as unknown;
    } catch {
      throw new SfuRequestError("Realtime SFU returned an invalid response.");
    }
  }
}
