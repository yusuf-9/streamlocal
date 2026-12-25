import { expect, test, vi } from "vitest";
import { recordMetric } from "./metrics";

function fixture(prepare: () => unknown) {
  const waitUntil = vi.fn<(promise: Promise<unknown>) => void>();
  const db = {
    prepare: vi.fn(() => ({
      bind: vi.fn(() => ({
        run: vi.fn(prepare),
      })),
    })),
  } as unknown as D1Database;
  return { context: { waitUntil }, db };
}

test("skips scheduling when diagnostics storage is not bound", () => {
  const waitUntil = vi.fn();
  recordMetric({ waitUntil }, undefined, "create", 0);
  expect(waitUntil).not.toHaveBeenCalled();
});

test("contains synchronous scheduling failures and logs no details", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { db } = fixture(async () => ({}));
    recordMetric(
      {
        waitUntil() {
          throw new Error("private scheduling detail");
        },
      },
      db,
      "join",
      0,
    );
    recordMetric(
      {
        waitUntil() {
          throw "unexpected";
        },
      },
      db,
      "join",
      0,
    );
    expect(warn).toHaveBeenNthCalledWith(1, "Daily metric scheduling failed.");
    expect(warn).toHaveBeenNthCalledWith(
      2,
      "Unexpected daily metric scheduling failure.",
    );
    expect(warn.mock.calls.flat().join(" ")).not.toContain("private");
  } finally {
    warn.mockRestore();
  }
});

test("records one column per event and swallows write rejections", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { context, db } = fixture(async () => ({}));
    recordMetric(context, db, "playback.started", Date.UTC(2100, 0, 1, 23, 59));
    const scheduled = context.waitUntil.mock.calls[0]?.[0];
    expect(await scheduled).toBe(true);
    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("ON CONFLICT(day) DO UPDATE SET"),
    );
    const bind = vi.mocked(db.prepare).mock.results[0]?.value.bind;
    expect(bind).toHaveBeenCalledWith("2100-01-01", 0, 1, 0);

    const failed = fixture(async () => {
      throw new Error("private database detail");
    });
    recordMetric(failed.context, failed.db, "create", 0);
    expect(await failed.context.waitUntil.mock.calls[0]?.[0]).toBe(false);
    expect(warn).toHaveBeenCalledWith("Daily metric write failed.");
    expect(warn.mock.calls.flat().join(" ")).not.toContain("private");
  } finally {
    warn.mockRestore();
  }
});
