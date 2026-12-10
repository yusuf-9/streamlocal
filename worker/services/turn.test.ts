import { describe, expect, it, vi } from "vitest";
import Config from "../core/config";
import { CloudflareTurnCredentials } from "./turn";

const config = new Config({
  APP_ENV: "development",
  MAX_PARTICIPANTS: "12",
  MAX_UPLOAD_BYTES: "2147483648",
  ROOM_TTL_SECONDS: "86400",
  RECONNECT_GRACE_SECONDS: "120",
  JWT_SECRET: "test-jwt-secret-that-is-long-enough-for-validation",
  REALTIME_TURN_KEY_ID: "turn-id",
  REALTIME_TURN_KEY_SECRET: "turn-secret",
} as never);

describe("Cloudflare TURN adapter", () => {
  it("returns generated ICE servers without exposing key credentials", async () => {
    const fetcher = vi.fn(async () =>
      Response.json(
        { iceServers: [{ urls: "turn:x", username: "u", credential: "p" }] },
        { status: 201 },
      ),
    );
    const turn = new CloudflareTurnCredentials(config, fetcher as typeof fetch);
    await expect(turn.createCredentials(600)).resolves.toEqual([
      { urls: "turn:x", username: "u", credential: "p" },
    ]);
    expect(fetcher).toHaveBeenCalledWith(
      "https://rtc.live.cloudflare.com/v1/turn/keys/turn-id/credentials/generate-ice-servers",
      expect.objectContaining({
        body: JSON.stringify({ ttl: 600 }),
        headers: expect.objectContaining({
          Authorization: "Bearer turn-secret",
        }),
      }),
    );
    expect(fetcher.mock.contexts[0]).toBe(globalThis);
  });

  it("preserves the upstream HTTP status for safe route diagnostics", async () => {
    const turn = new CloudflareTurnCredentials(
      config,
      vi.fn(
        async () => new Response("unauthorized", { status: 401 }),
      ) as typeof fetch,
    );
    await expect(turn.createCredentials(3600)).rejects.toMatchObject({
      name: "TurnCredentialError",
      upstreamStatus: 401,
    });
  });

  it("accepts Cloudflare ICE entries with additional standard fields", async () => {
    const turn = new CloudflareTurnCredentials(
      config,
      vi.fn(async () =>
        Response.json(
          {
            iceServers: [
              {
                urls: "turn:x",
                username: "u",
                credential: "p",
                credentialType: "password",
              },
            ],
          },
          { status: 201 },
        ),
      ) as typeof fetch,
    );
    await expect(turn.createCredentials(3600)).resolves.toEqual([
      { urls: "turn:x", username: "u", credential: "p" },
    ]);
  });
});
