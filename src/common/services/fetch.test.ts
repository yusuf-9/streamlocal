import { z } from "zod";
import { expect, test, vi } from "vitest";
import { FetchAdapter } from "./fetch";

test("validates a successful response, sends credentials only on same-origin API paths and forwards cancellation", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ value: 2 }));
  const client = new FetchAdapter(fetcher, "https://app.invalid");
  const signal = new AbortController().signal;
  expect(
    await client.json("/api/fixture", z.object({ value: z.number() }), {
      token: "fixture",
      signal,
    }),
  ).toEqual([{ value: 2 }, null]);
  expect(fetcher.mock.calls).toHaveLength(1);
  const [, init] = fetcher.mock.calls[0];
  expect(new Headers(init?.headers).get("Authorization")).toBe(
    "Bearer fixture",
  );
  expect(init?.signal).toBe(signal);
  expect(init?.redirect).toBe("error");
  expect(
    await client.json("https://other.invalid/api/fixture", z.unknown(), {
      token: "fixture",
    }),
  ).toEqual([null, "INVALID_INPUT"]);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("normalizes malformed, network and server errors to safe codes", async () => {
  const schema = z.object({ value: z.number() });
  const client = new FetchAdapter(
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({ value: "oops" }))
      .mockResolvedValueOnce(
        Response.json(
          { code: "NAME_TAKEN", message: "unsafe input" },
          { status: 409 },
        ),
      )
      .mockRejectedValueOnce(new Error("sensitive detail")),
    "https://app.invalid",
  );
  expect(await client.json("/api/fixture", schema)).toEqual([
    null,
    "UNAVAILABLE",
  ]);
  expect(await client.json("/api/fixture", schema)).toEqual([
    null,
    "NAME_TAKEN",
  ]);
  expect(await client.json("/api/fixture", schema)).toEqual([
    null,
    "UNAVAILABLE",
  ]);
});
