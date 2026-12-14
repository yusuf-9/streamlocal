import Config, { type RealtimeSfuConfig } from "../core/config";
import { z } from "zod";
import {
  voiceAnswerSchema,
  voiceMidSchema,
  voiceOfferSchema,
} from "../../src/shared/contracts/voice";

const trackResultSchema = z.object({
  mid: voiceMidSchema,
  trackName: z.string().min(1).optional(),
  sessionId: z.string().min(1).optional(),
  errorCode: z.string().optional(),
});
const responseEnvelopeSchema = z.object({ errorCode: z.string().optional() });
const sessionIdSchema = z.string().min(1).max(128);
const MAX_TRACKS_PER_REQUEST = 64;
const REQUEST_TIMEOUT_MS = 5_000;

type Offer = z.infer<typeof voiceOfferSchema>;
type Answer = z.infer<typeof voiceAnswerSchema>;

export class SfuRequestError extends Error {
  constructor(
    message: string,
    public readonly upstreamStatus?: number,
    public readonly reason:
      "upstream" | "invalid-batch" | "subscription-rejected" = "upstream",
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "SfuRequestError";
  }
}

export interface RealtimeSfuService {
  createSession(): Promise<{ sessionId: string }>;
  publishTracks(
    sessionId: string,
    description: Offer,
    tracks: Array<{ mid: string; trackName: string }>,
  ): Promise<Answer>;
  subscribeTracks(
    sessionId: string,
    publications: Array<{ sessionId: string; trackName: string }>,
  ): Promise<{
    sessionDescription: Offer;
    tracks: Array<{ sessionId: string; trackName: string; mid: string }>;
  }>;
  renegotiate(sessionId: string, description: Answer): Promise<void>;
  findTrackMids(sessionId: string, trackName: string): Promise<string[] | null>;
  closeTracks(sessionId: string, mids: string[]): Promise<void>;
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
    const parsed = z.object({ sessionId: sessionIdSchema }).safeParse(response);
    if (!parsed.success)
      throw new Error("Realtime SFU returned an invalid session response.");
    return parsed.data;
  }

  public async publishTracks(
    sessionId: string,
    description: Offer,
    tracks: Array<{ mid: string; trackName: string }>,
  ): Promise<Answer> {
    if (tracks.length < 1 || tracks.length > MAX_TRACKS_PER_REQUEST) {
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
        sessionDescription: voiceAnswerSchema,
        tracks: z.array(trackResultSchema),
        requiresImmediateRenegotiation: z.literal(false).optional(),
      })
      .safeParse(response);
    if (
      !parsed.success ||
      tracks.some(
        ({ mid, trackName }) =>
          !parsed.data.tracks.some(
            (track) =>
              !track.errorCode &&
              track.mid === mid &&
              track.trackName === trackName,
          ),
      )
    )
      throw new SfuRequestError("Realtime SFU publication failed.");
    return parsed.data.sessionDescription;
  }

  public async subscribeTracks(
    sessionId: string,
    publications: Array<{ sessionId: string; trackName: string }>,
  ) {
    if (
      publications.length < 1 ||
      publications.length > MAX_TRACKS_PER_REQUEST
    ) {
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
    const rejection = z
      .object({
        sessionDescription: z.undefined().optional(),
        requiresImmediateRenegotiation: z.literal(false).optional(),
        tracks: z.tuple([
          z.object({
            mid: z.literal("").optional(),
            sessionId: sessionIdSchema.optional(),
            trackName: z.string().min(1).optional(),
            errorCode: z.enum(["not_found_track_error", "empty_track_error"]),
          }),
        ]),
      })
      .safeParse(response);
    // A single request and a single rejection identify the same track unless
    // the provider supplies conflicting locators. No mid or SDP may be allocated.
    if (rejection.success && publications.length === 1) {
      const [track] = rejection.data.tracks;
      const [publication] = publications;
      if (
        (track.trackName === undefined ||
          track.trackName === publication.trackName) &&
        (track.sessionId === undefined ||
          track.sessionId === publication.sessionId)
      )
        throw new SfuRequestError(
          "Realtime SFU rejected the subscription.",
          undefined,
          "subscription-rejected",
        );
    }

    const parsed = z
      .object({
        sessionDescription: voiceOfferSchema,
        requiresImmediateRenegotiation: z.literal(true),
        tracks: z.array(
          z.object({
            mid: voiceMidSchema,
            sessionId: sessionIdSchema,
            trackName: z.string().min(1),
            errorCode: z.literal("").optional(),
          }),
        ),
      })
      .safeParse(response);
    if (
      !parsed.success ||
      publications.length !== parsed.data.tracks.length ||
      publications.some(
        ({ sessionId, trackName }) =>
          !parsed.data.tracks.some(
            (track) =>
              track.sessionId === sessionId && track.trackName === trackName,
          ),
      )
    )
      throw new SfuRequestError("Realtime SFU subscription failed.");
    return parsed.data;
  }

  public async renegotiate(
    sessionId: string,
    description: Answer,
  ): Promise<void> {
    await this.request(
      `/apps/${encodeURIComponent(this.config.appId)}/sessions/${encodeURIComponent(sessionId)}/renegotiate`,
      {
        method: "PUT",
        body: JSON.stringify({ sessionDescription: description }),
      },
    );
  }

  /**
   * Force-closes tracks by their owning mids in provider-sized batches.
   * Retrying a confirmed or already absent mid is idempotent.
   */
  public async closeTracks(sessionId: string, mids: string[]): Promise<void> {
    const sessionPath = this.sessionPath(sessionId);
    const trackMids = [...new Set(mids)];
    for (
      let index = 0;
      index < trackMids.length;
      index += MAX_TRACKS_PER_REQUEST
    )
      await this.closeBatch(
        sessionPath,
        trackMids.slice(index, index + MAX_TRACKS_PER_REQUEST),
      );
  }

  /**
   * Identifies allocations by their publication name on the inspected session.
   * An empty list leaves an interrupted allocation unresolved; null means the
   * provider confirmed the session has ended.
   */
  public async findTrackMids(
    sessionId: string,
    trackName: string,
  ): Promise<string[] | null> {
    const sessionPath = this.sessionPath(sessionId);
    try {
      const response = await this.request(sessionPath, { method: "GET" });
      const inspection = z
        .object({
          tracks: z.array(
            z.object({ mid: voiceMidSchema, trackName: z.string().min(1) }),
          ),
        })
        .safeParse(response);
      if (!inspection.success)
        throw new SfuRequestError(
          "Realtime SFU returned an invalid session inspection.",
        );
      return inspection.data.tracks
        .filter((track) => track.trackName === trackName)
        .map(({ mid }) => mid);
    } catch (error: unknown) {
      if (error instanceof SfuRequestError && error.upstreamStatus === 410)
        return null;
      throw error;
    }
  }

  private async closeBatch(sessionPath: string, mids: string[]): Promise<void> {
    let response: unknown;
    try {
      response = await this.request(
        `${sessionPath}/tracks/close`,
        {
          method: "PUT",
          body: JSON.stringify({
            tracks: mids.map((mid) => ({ mid })),
            force: true,
          }),
        },
        true,
      );
    } catch (error: unknown) {
      // Cloudflare documents 410 on session inspection as positive evidence
      // that the session has ended. Never infer deletion from a 425 or 404.
      if (
        !(error instanceof SfuRequestError) ||
        ![410, 425].includes(error.upstreamStatus ?? 0)
      )
        throw error;
      try {
        await this.request(sessionPath, { method: "GET" });
      } catch (inspection: unknown) {
        if (
          inspection instanceof SfuRequestError &&
          inspection.upstreamStatus === 410
        )
          return;
        throw new SfuRequestError(
          "Realtime SFU closure could not be confirmed.",
          undefined,
          "upstream",
          { cause: inspection },
        );
      }
      throw error;
    }
    const parsed = z
      .object({ tracks: z.array(trackResultSchema) })
      .safeParse(response);
    if (
      !parsed.success ||
      mids.some(
        (mid) =>
          !parsed.data.tracks.some(
            (track) =>
              track.mid === mid &&
              (!track.errorCode || track.errorCode === "close_track_error"),
          ),
      )
    )
      throw new SfuRequestError("Realtime SFU track closure failed.");
  }

  private sessionPath(sessionId: string): string {
    return `/apps/${encodeURIComponent(this.config.appId)}/sessions/${encodeURIComponent(sessionId)}`;
  }

  private async request(
    path: string,
    init: RequestInit,
    allowItemResults = false,
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetcher(
        `https://rtc.live.cloudflare.com/v1${path}`,
        {
          ...init,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          redirect: "manual",
          headers: {
            Authorization: `Bearer ${this.config.appSecret}`,
            "Content-Type": "application/json",
          },
        },
      );
    } catch (error) {
      if (error instanceof SfuRequestError) throw error;
      throw new SfuRequestError(
        "Realtime SFU request failed.",
        undefined,
        "upstream",
        { cause: error },
      );
    }
    if (!response.ok) {
      throw new SfuRequestError(
        `Realtime SFU request failed (HTTP ${response.status}).`,
        response.status,
      );
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch (error: unknown) {
      throw new SfuRequestError(
        "Realtime SFU returned invalid JSON.",
        undefined,
        "upstream",
        { cause: error },
      );
    }
    const parsed = responseEnvelopeSchema.safeParse(body);
    if (!parsed.success || (parsed.data.errorCode && !allowItemResults))
      throw new SfuRequestError("Realtime SFU rejected the operation.");
    return body;
  }
}
