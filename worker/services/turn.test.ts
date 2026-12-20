import { describe, expect, it, vi } from "vitest";
import Config from "../core/config";
import { CloudflareTurnCredentials } from "./turn";

const config = new Config({
  APP_ENV: "development",
  JWT_SECRET: "test-jwt-secret-that-is-long-enough-for-validation",
  REALTIME_TURN_KEY_ID: "turn-id",
  REALTIME_TURN_KEY_SECRET: "turn-secret",
});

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

it("preserves the configured 24 hour default and accepts the provider's 48 hour ceiling", async () => {
  const fetcher = vi.fn(async () =>
    Response.json({
      iceServers: [{ urls: "turn:x", username: "u", credential: "p" }],
    }),
  );
  const turn = new CloudflareTurnCredentials(config, fetcher);
  await turn.createCredentials(config.app.turnTtlSeconds);
  await turn.createCredentials(172_800);
  await expect(turn.createCredentials(172_801)).rejects.toThrow("lifetime");
  expect(fetcher).toHaveBeenNthCalledWith(
    1,
    expect.any(String),
    expect.objectContaining({ body: JSON.stringify({ ttl: 86_400 }) }),
  );
  expect(fetcher).toHaveBeenNthCalledWith(
    2,
    expect.any(String),
    expect.objectContaining({ body: JSON.stringify({ ttl: 172_800 }) }),
  );
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each([
  [
    async () => {
      throw new DOMException("private", "TimeoutError");
    },
    "timeout",
  ],
  [
    async () => {
      throw new TypeError("private");
    },
    "network",
  ],
  [
    async () => {
      throw "private";
    },
    "turn",
  ],
  [async () => new Response("private"), "invalid"],
  [async () => Response.json({}), "invalid"],
  [async () => new Response("private", { status: 429 }), "limited"],
  [async () => new Response("private", { status: 504 }), "timeout"],
])("preserves safe TURN cause %#", async (fetcher, reason) => {
  const turn = new CloudflareTurnCredentials(config, fetcher);
  await expect(turn.createCredentials(600)).rejects.toMatchObject({ reason });
});
