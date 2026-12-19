import { expect, test, vi } from "vitest";
import { ErrorReportingService } from "./error-reporting";
import { FetchAdapter } from "./fetch";

test("preserves safe raw fields without forwarding secrets or invoking toJSON", async () => {
  const send = vi.fn(async () => {
    throw "offline";
  });
  const reporter = new ErrorReportingService(
    new FetchAdapter(send, "https://example.test"),
    "iPhone Safari",
  );
  const error = {
    type: "networkError",
    details: "manifestLoadError",
    fatal: true,
    response: { code: 403, url: "secret" },
    message: "secret",
    toJSON() {
      throw Error("secret");
    },
  };
  const id = reporter.report("hls", error);
  expect(id).toMatch(/^[a-f0-9-]{36}$/);
  expect(reporter.report("hls", error)).not.toBe(id);
  await Promise.resolve();
  expect(send).toHaveBeenCalledTimes(2);
  const [, options] = vi.mocked(send as typeof fetch).mock.calls[0]!;
  expect(options?.credentials).toBe("omit");
  expect(options?.body).not.toContain("secret");
  expect(JSON.parse(String(options?.body))).toMatchObject({
    id,
    rawError: {
      type: error.type,
      details: error.details,
      fatal: true,
      response: { code: 403 },
    },
  });
});

test("hostile getters, cycles, and non-Error rejections do not leak data or interrupt delivery", () => {
  const sendError = vi.fn(async () => {});
  const reporter = new ErrorReportingService({ sendError }, "Firefox");
  const error = {
    name: "TypeError",
    get message() {
      throw new Error("secret");
    },
    get error() {
      return this;
    },
    stack: "secret",
  };
  reporter.report("runtime", error);
  reporter.report("rejection", "secret");
  expect(sendError).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({
      rawError: { name: "TypeError", error: { name: "TypeError" } },
    }),
  );
  expect(sendError).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({ rawError: {} }),
  );
});

test("a failed diagnostic request never triggers another report", async () => {
  const fetcher = vi.fn<typeof fetch>(
    async () => new Response(null, { status: 503 }),
  );
  const http = new FetchAdapter(fetcher, "https://example.test");
  const browser = Object.assign(new EventTarget(), {
    navigator: { userAgent: "Firefox" },
    crypto,
  });
  const { installReporting } = await import("./error-reporting");
  const dispose = installReporting(browser as unknown as Window, http);
  try {
    browser.dispatchEvent(
      Object.assign(new Event("error"), { error: new TypeError("private") }),
    );
    browser.dispatchEvent(
      Object.assign(new Event("unhandledrejection"), { reason: "private" }),
    );
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(
      fetcher.mock.calls.map(
        ([, init]) => JSON.parse(String(init?.body)).operation,
      ),
    ).toEqual(["runtime", "rejection"]);
  } finally {
    dispose();
  }
  browser.dispatchEvent(new Event("error"));
  expect(fetcher).toHaveBeenCalledTimes(2);
});
