// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { createBrowserDependencies } from "./browser-dependencies";

const admission = {
  roomId: "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41",
  participantId: "183cac1d-78fe-4d42-9871-0ddb2332812c",
  token: "fixture.payload.signature",
  createdAt: 0,
  expiresAt: 10_000,
  isHost: true,
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.sessionStorage.clear();
});

async function createRoom() {
  vi.useFakeTimers({ now: 100 });
  vi.stubGlobal("fetch", async () => Response.json(admission, { status: 201 }));
  const { roomsApi, identity } = createBrowserDependencies(window);
  expect(
    await roomsApi.create({
      name: "Movie night",
      displayName: "Sam",
      turnstileToken: "ok",
    }),
  ).toEqual([admission, null]);
  expect(identity.read(admission.roomId)).toEqual(admission);
}

test("the API and room share an identity that survives a tab reload", async () => {
  await createRoom();
  const next = createBrowserDependencies(window);
  expect(next.identity.read(admission.roomId)).toEqual(admission);
});

test.each([
  [new DOMException("private detail", "SecurityError"), "Access denied"],
  [
    Object.assign(new Error("private detail"), { name: "private detail" }),
    "Unexpected storage failure",
  ],
  ["private detail", "Unexpected storage failure"],
])(
  "blocked storage keeps the admission in this runtime only (%#)",
  async (error, reason) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw error;
    });
    await createRoom();
    expect(
      createBrowserDependencies(window).identity.read(admission.roomId),
    ).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
    for (const call of warn.mock.calls) {
      expect(call).toEqual([
        "Browser sessionStorage is unavailable. Room sessions last until reload.",
        reason,
      ]);
    }
  },
);

test("the browser timer adapter cancels deferred callbacks", () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn());
  const { browser } = createBrowserDependencies(window);
  const callback = vi.fn();
  const active = vi.fn();
  const cancel = browser.later(callback, 100);
  browser.later(active, 100);
  cancel();
  vi.advanceTimersByTime(99);
  expect(active).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(active).toHaveBeenCalledOnce();
  expect(callback).not.toHaveBeenCalled();
});
