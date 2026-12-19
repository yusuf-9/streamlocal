import { expect, test, vi } from "vitest";
import { readAdmission } from "./admission";

test("cancels the underlying request body immediately on byte overflow", async () => {
  const cancelled = vi.fn();
  const chunk = new TextEncoder().encode(" ".repeat(9000));
  const pull = vi.fn(
    (controller: ReadableStreamDefaultController<Uint8Array>) => {
      controller.enqueue(chunk);
    },
  );
  const stream = new ReadableStream({ pull, cancel: cancelled });
  const request = new Request(
    "https://test.invalid/api/rooms/create-and-join",
    {
      method: "POST",
      body: stream,
      ...{ duplex: "half" },
    },
  );
  expect(await readAdmission(request)).toEqual([null, 413]);
  expect(cancelled).toHaveBeenCalledOnce();
});

test.each(["exception", "primitive"])(
  "cancellation %s preserves overflow and releases the reader without raw diagnostics",
  async (kind) => {
    const diagnostic = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(16385));
      },
      cancel() {
        return Promise.reject(
          kind === "exception"
            ? new Error("private fixture")
            : "private fixture",
        );
      },
    });
    try {
      const request = new Request(
        "https://test.invalid/api/rooms/create-and-join",
        { method: "POST", body: stream, ...{ duplex: "half" } },
      );
      expect(await readAdmission(request)).toEqual([null, 413]);
      expect(request.body?.locked).toBe(false);
      expect(diagnostic).toHaveBeenCalledExactlyOnceWith(
        kind === "exception"
          ? "Admission body cancellation failed."
          : "Unexpected admission body cancellation failure.",
      );
    } finally {
      diagnostic.mockRestore();
    }
  },
);
