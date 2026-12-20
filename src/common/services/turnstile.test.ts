// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import TurnstileService from "./turnstile";
import type { TurnstileOptions } from "./turnstile.types";

function widget(remove = vi.fn()) {
  let options: TurnstileOptions | undefined;
  const browser = {
    document,
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    turnstile: {
      render: (_container: HTMLElement, current: TurnstileOptions) => {
        options = current;
        return "widget";
      },
      remove,
    },
  };
  return {
    service: new TurnstileService(browser),
    options: () => options,
    remove,
  };
}

test("cancels a pending challenge and removes its widget exactly once", async () => {
  const fixture = widget();
  const controller = new AbortController();
  const result = fixture.service.challenge(
    document.createElement("div"),
    "site",
    controller.signal,
  );
  await Promise.resolve();
  expect(fixture.options()).toBeDefined();
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  fixture.options()?.callback("stale");
  expect(fixture.remove).toHaveBeenCalledExactlyOnceWith("widget");
});

test("keeps a challenge error and a non-Error cleanup failure as separate causes", async () => {
  const failure = "fixture removal failed";
  const fixture = widget(
    vi.fn(() => {
      throw failure;
    }),
  );
  const container = document.createElement("div");
  container.append(document.createElement("iframe"));
  const result = fixture.service.challenge(
    container,
    "site",
    new AbortController().signal,
  );
  await Promise.resolve();
  fixture.options()?.["expired-callback"]();
  await expect(result).rejects.toMatchObject({
    name: "AggregateError",
    errors: [
      expect.objectContaining({ name: "AdmissionChallengeError" }),
      failure,
    ],
  });
  expect(container.childElementCount).toBe(0);
});

test("a provider timeout settles the challenge and removes its widget", async () => {
  const fixture = widget();
  const result = fixture.service.challenge(
    document.createElement("div"),
    "site",
    new AbortController().signal,
  );
  await Promise.resolve();
  fixture.options()?.["timeout-callback"]();
  await expect(result).rejects.toMatchObject({
    name: "AdmissionChallengeError",
    message: expect.stringContaining("timed out"),
  });
  expect(fixture.remove).toHaveBeenCalledOnce();
});

test.each([
  ["110620", "timed out"],
  ["110100", "configured"],
  ["200500", "loaded"],
  ["200100", "clock"],
  ["private", "check failed"],
])("interprets safe challenge callback %s", async (code, explanation) => {
  const fixture = widget();
  const result = fixture.service.challenge(
    document.createElement("div"),
    "site",
    new AbortController().signal,
  );
  await Promise.resolve();
  fixture.options()?.["error-callback"](code);
  await expect(result).rejects.toThrow(explanation);
});

test("a cleanup error after success does not disclose the thrown value", async () => {
  const fixture = widget(
    vi.fn(() => {
      throw new Error("private");
    }),
  );
  const result = fixture.service.challenge(
    document.createElement("div"),
    "site",
    new AbortController().signal,
  );
  await Promise.resolve();
  fixture.options()?.callback("token");
  await expect(result).rejects.toMatchObject({
    message: "The browser could not reset the security check. Reload the page.",
  });
});
