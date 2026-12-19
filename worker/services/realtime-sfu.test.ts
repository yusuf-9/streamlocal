import { describe, expect, it, vi } from "vitest";
import Config from "../core/config";
import { CloudflareRealtimeSfu } from "./realtime-sfu";

const config = new Config({
  APP_ENV: "development",
  JWT_SECRET: "test-jwt-secret-that-is-long-enough-for-validation",
  REALTIME_SFU_APP_ID: "app-id",
  REALTIME_SFU_APP_SECRET: "app-secret",
});

describe("Cloudflare Realtime SFU adapter", () => {
  it("creates a session and exchanges a local description", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ sessionId: "session-1" }))
      .mockResolvedValueOnce(
        Response.json({
          sessionDescription: { type: "answer", sdp: "sfu-answer" },
          tracks: [{ mid: "0", trackName: "microphone" }],
        }),
      );
    const sfu = new CloudflareRealtimeSfu(config, fetcher as typeof fetch);

    await expect(sfu.createSession()).resolves.toEqual({
      sessionId: "session-1",
    });
    expect(fetcher.mock.contexts[0]).toBe(globalThis);
    await expect(
      sfu.publishTracks("session-1", { type: "offer", sdp: "offer" }, [
        { mid: "0", trackName: "microphone" },
      ]),
    ).resolves.toEqual({ type: "answer", sdp: "sfu-answer" });
    expect(fetcher).toHaveBeenNthCalledWith(
      1,
      "https://rtc.live.cloudflare.com/v1/apps/app-id/sessions/new",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer app-secret",
        }),
      }),
    );
  });

  it("does not treat a failed track item as a successful publication", async () => {
    const sfu = new CloudflareRealtimeSfu(
      config,
      vi.fn(async () =>
        Response.json({
          sessionDescription: { type: "answer", sdp: "provider-answer" },
          tracks: [{ mid: "0", trackName: "mic", errorCode: "provider_error" }],
        }),
      ),
    );
    await expect(
      sfu.publishTracks("session", { type: "offer", sdp: "offer" }, [
        { mid: "0", trackName: "mic" },
      ]),
    ).rejects.toThrow("Realtime SFU");
  });

  it("correlates forced close by receiving session mid and accepts an already-closed item", async () => {
    const fetcher = vi.fn(async () =>
      Response.json({
        tracks: [{ mid: "1", errorCode: "close_track_error" }],
        requiresImmediateRenegotiation: false,
      }),
    );
    const sfu = new CloudflareRealtimeSfu(config, fetcher);
    await sfu.closeTracks("session", ["1"]);
    expect(fetcher).toHaveBeenCalledWith(
      "https://rtc.live.cloudflare.com/v1/apps/app-id/sessions/session/tracks/close",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ tracks: [{ mid: "1" }], force: true }),
      }),
    );
  });

  it("keeps the failed closure batch pending after closing at most 64 tracks per call", async () => {
    const batchSizes: number[] = [];
    const fetcher = vi.fn(
      async (_url: RequestInfo | URL, init?: RequestInit) => {
        const { tracks } = JSON.parse(String(init?.body)) as {
          tracks: Array<{ mid: string }>;
        };
        batchSizes.push(tracks.length);
        return Response.json({
          tracks: tracks.map(({ mid }) =>
            mid === "64" && batchSizes.length === 2
              ? { mid, errorCode: "internal_error" }
              : { mid, errorCode: "close_track_error" },
          ),
        });
      },
    );
    const sfu = new CloudflareRealtimeSfu(config, fetcher);
    const mids = Array.from({ length: 65 }, (_, index) => String(index));
    await expect(sfu.closeTracks("session", mids)).rejects.toThrow(
      "closure failed",
    );
    await expect(sfu.closeTracks("session", mids)).resolves.toBeUndefined();
    expect(batchSizes).toEqual([64, 1, 64, 1]);
  });

  it("distinguishes a correlated single-track rejection from an uncertain result", async () => {
    const failure = {
      sessionId: "publisher",
      trackName: "microphone",
      errorCode: "empty_track_error",
    };
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          tracks: [failure],
          requiresImmediateRenegotiation: false,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          tracks: [failure],
          requiresImmediateRenegotiation: true,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ tracks: [{ errorCode: "not_found_track_error" }] }),
      )
      .mockResolvedValueOnce(
        Response.json({ tracks: [{ ...failure, trackName: "different" }] }),
      );
    const sfu = new CloudflareRealtimeSfu(config, fetcher as typeof fetch);
    const tracks = [{ sessionId: "publisher", trackName: "microphone" }];
    await expect(sfu.subscribeTracks("receiver", tracks)).rejects.toMatchObject(
      { reason: "subscription-rejected" },
    );
    await expect(sfu.subscribeTracks("receiver", tracks)).rejects.toMatchObject(
      { reason: "upstream" },
    );
    await expect(sfu.subscribeTracks("receiver", tracks)).rejects.toMatchObject(
      { reason: "subscription-rejected" },
    );
    await expect(sfu.subscribeTracks("receiver", tracks)).rejects.toMatchObject(
      { reason: "upstream" },
    );
  });

  it("distinguishes empty inspection, a matching mid and an ended session", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ tracks: [] }))
      .mockResolvedValueOnce(
        Response.json({
          tracks: [
            { location: "remote", trackName: "publication", mid: "2" },
            { location: "local", trackName: "different", mid: "0" },
          ],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ errorCode: "session_error" }, { status: 410 }),
      );
    const sfu = new CloudflareRealtimeSfu(config, fetcher as typeof fetch);
    await expect(sfu.findTrackMids("receiver", "publication")).resolves.toEqual(
      [],
    );
    await expect(sfu.findTrackMids("receiver", "publication")).resolves.toEqual(
      ["2"],
    );
    await expect(
      sfu.findTrackMids("receiver", "publication"),
    ).resolves.toBeNull();
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining("/sessions/receiver"),
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("confirms a gone session after a rejected forced close", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ errorCode: "session_error" }, { status: 425 }),
      )
      .mockResolvedValueOnce(
        Response.json({ errorCode: "session_error" }, { status: 410 }),
      );
    const sfu = new CloudflareRealtimeSfu(config, fetcher as typeof fetch);
    await sfu.closeTracks("session", ["1"]);
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      "https://rtc.live.cloudflare.com/v1/apps/app-id/sessions/session",
      expect.objectContaining({ method: "GET", redirect: "manual" }),
    );
  });

  it("rejects unsuccessful SFU responses without leaking response bodies", async () => {
    const sfu = new CloudflareRealtimeSfu(
      config,
      vi.fn(
        async () => new Response("secret details", { status: 500 }),
      ) as typeof fetch,
    );
    const error = await sfu.createSession().then(
      () => {
        throw new Error("Expected the SFU request to fail.");
      },
      (cause: unknown) => cause,
    );
    expect(error).toMatchObject({ upstreamStatus: 500 });
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("500");
    expect((error as Error).message).not.toContain("secret details");
    expect(String(error)).not.toContain("secret details");
  });

  it("reports an invalid track batch separately from an upstream failure", async () => {
    const sfu = new CloudflareRealtimeSfu(
      config,
      vi.fn(async () => Response.json({})) as typeof fetch,
    );
    const error = await sfu
      .publishTracks("session-1", { type: "offer", sdp: "offer" }, [])
      .then(
        () => {
          throw new Error("Expected the track batch to be rejected.");
        },
        (cause: unknown) => cause,
      );
    expect(error).toMatchObject({ reason: "invalid-batch" });
    expect(error).not.toMatchObject({ upstreamStatus: expect.any(Number) });
  });
});

it.each([
  [
    () => Response.json({ errorCode: "session_error" }, { status: 410 }),
    { failure: "http", upstreamStatus: 410, providerCode: "session_error" },
  ],
  [
    () => Response.json({ errorCode: "Bearer private" }),
    { failure: "rejected", providerCode: "unknown" },
  ],
  [
    () => Response.json({ tracks: [{ errorCode: "internal_error" }] }),
    {
      failure: "track-rejected",
      providerCode: "internal_error",
      upstreamStatus: 200,
    },
  ],
  [
    () => Response.json({ tracks: [] }),
    { failure: "invalid-response", validationField: "sessionDescription" },
  ],
  [
    () =>
      Response.json({
        sessionDescription: { type: "answer", sdp: "private" },
        tracks: [],
      }),
    { failure: "track-mismatch" },
  ],
  [() => new Response("private"), { failure: "invalid-json" }],
  [
    () => {
      throw new DOMException("private", "TimeoutError");
    },
    { failure: "timeout" },
  ],
  [
    () => {
      throw "private";
    },
    { failure: "network" },
  ],
] as const)("classifies publication errors %#", async (respond, expected) => {
  const sfu = new CloudflareRealtimeSfu(config, async () => respond());
  await expect(
    sfu.publishTracks("session", { type: "offer", sdp: "private" }, [
      { mid: "0", trackName: "mic" },
    ]),
  ).rejects.toMatchObject(expected);
});

it("accepts a slow publication without imposing an SFU deadline", async () => {
  vi.useFakeTimers();
  try {
    const answer = { type: "answer", sdp: "sfu-answer" };
    const tracks = [{ mid: "0", trackName: "mic" }];
    const fetcher = vi.fn(
      async (_url: RequestInfo | URL, init?: RequestInit) => {
        await new Promise<void>((resolve) => setTimeout(resolve, 8_000));
        init?.signal?.throwIfAborted();
        return Response.json({ sessionDescription: answer, tracks });
      },
    );
    const sfu = new CloudflareRealtimeSfu(config, fetcher);
    const publication = sfu.publishTracks(
      "session",
      { type: "offer", sdp: "offer" },
      tracks,
    );
    await vi.advanceTimersByTimeAsync(8_000);
    await expect(publication).resolves.toEqual(answer);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0][1]?.signal).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
