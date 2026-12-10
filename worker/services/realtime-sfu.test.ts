import { describe, expect, it, vi } from "vitest";
import Config from "../core/config";
import {
  CloudflareRealtimeSfu,
  SfuRequestError,
  sfuFailure,
} from "./realtime-sfu";

const config = new Config({
  APP_ENV: "development",
  MAX_PARTICIPANTS: "12",
  MAX_UPLOAD_BYTES: "2147483648",
  ROOM_TTL_SECONDS: "86400",
  RECONNECT_GRACE_SECONDS: "120",
  JWT_SECRET: "test-jwt-secret-that-is-long-enough-for-validation",
  REALTIME_SFU_APP_ID: "app-id",
  REALTIME_SFU_APP_SECRET: "app-secret",
} as never);

describe("Cloudflare Realtime SFU adapter", () => {
  it("creates a session and exchanges a local description", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ sessionId: "session-1" }))
      .mockResolvedValueOnce(
        Response.json({
          sessionDescription: { type: "answer", sdp: "sfu-answer" },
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

  it("maps a track-batch failure to 400 and an upstream status to 502", () => {
    expect(
      sfuFailure(new SfuRequestError("batch", undefined, "invalid-batch")),
    ).toMatchObject({
      statusCode: 400,
      code: "INVALID_REQUEST",
    });
    const upstream = sfuFailure(new SfuRequestError("upstream", 503));
    expect(upstream).toMatchObject({
      statusCode: 502,
      code: "SFU_UNAVAILABLE",
    });
    expect(upstream.detail).toContain("503");
    expect(upstream.detail).not.toContain("secret details");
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
