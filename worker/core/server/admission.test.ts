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
