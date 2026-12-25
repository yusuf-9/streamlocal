import { expect, test, vi } from "vitest";
import { submitBugReport } from "./bug-reports";

const draft = { id: crypto.randomUUID(), description: "Screen froze." };

test("sends only validated content without credentials and requires a receipt", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect(
    await submitBugReport(fetcher, "Chrome", {
      ...draft,
      description: "token=secret",
    }),
  ).toBe("invalid");
  expect(fetcher).not.toHaveBeenCalled();
  expect(await submitBugReport(fetcher, "Chrome", draft)).toBe("saved");
  expect(fetcher).toHaveBeenCalledWith(
    "/api/bug-reports",
    expect.objectContaining({
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      method: "POST",
      mode: "same-origin",
    }),
  );
  expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({
    ...draft,
    browser: "Chrome",
    platform: "other",
  });
  for (const status of [
    200, 204, 400, 403, 405, 408, 413, 415, 429, 500, 503,
  ]) {
    fetcher.mockResolvedValueOnce(new Response(null, { status }));
    expect(await submitBugReport(fetcher, "Chrome", draft)).toBe(
      status === 204
        ? "saved"
        : status === 400 || status === 413
          ? "invalid"
          : status === 408 || status === 429 || status >= 500
            ? "unconfirmed"
            : "unexpected",
    );
  }
});

test("distinguishes offline, timeout and unexpected rejection without retrying", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new TypeError())
    .mockRejectedValueOnce(new DOMException("", "TimeoutError"))
    .mockRejectedValueOnce(new DOMException("", "AbortError"))
    .mockRejectedValueOnce("unexpected");
  expect(await submitBugReport(fetcher, "", draft)).toBe("unconfirmed");
  expect(await submitBugReport(fetcher, "", draft)).toBe("unconfirmed");
  expect(await submitBugReport(fetcher, "", draft)).toBe("unconfirmed");
  expect(await submitBugReport(fetcher, "", draft)).toBe("unexpected");
  expect(fetcher).toHaveBeenCalledTimes(4);
});
