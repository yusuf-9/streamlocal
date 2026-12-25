import { z } from "zod";
import { expect, test, vi } from "vitest";
import * as reporting from "./error-reporting";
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

test("metrics outages stay silent and malformed error responses remain actionable", async () => {
  const report = vi.spyOn(reporting, "reportError");
  const client = new FetchAdapter(
    async () => Response.json({ code: "NAME_TAKEN" }, { status: 503 }),
    "https://app.invalid",
  );
  try {
    await client.json("/api/metrics", z.unknown());
    expect(report).not.toHaveBeenCalled();
    await client.json("/api/rooms/test/join", z.unknown());
    expect(report).toHaveBeenCalledExactlyOnceWith("join", {}, 503);
  } finally {
    report.mockRestore();
  }
});

test("only anonymous metrics reads honor the public response cache", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({}));
  const client = new FetchAdapter(fetcher, "https://app.invalid");
  await client.json("/api/metrics", z.unknown());
  await client.json("/api/metrics", z.unknown(), { token: "fixture" });
  await client.json("/api/rooms/test/invitation", z.unknown());
  expect(fetcher.mock.calls.map(([, init]) => init?.cache)).toEqual([
    "default",
    "no-store",
    "no-store",
  ]);
});
