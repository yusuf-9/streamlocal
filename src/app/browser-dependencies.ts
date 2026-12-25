import { submitBugReport } from "@/common/services/bug-reports";
import { RoomsApi } from "@/common/api/rooms";
import { FetchAdapter } from "@/common/services/fetch";
import { createRoomIdentity } from "@/common/services/identity";
import TurnstileService from "@/common/services/turnstile";
import type { AppDependencies } from "./contexts/dependency.context";

/**
 * Browsers can deny access to the storage object itself before any read.
 * A null store keeps admission available for the running page.
 */
function roomStorage(browser: Window): Storage | null {
  try {
    return browser.sessionStorage;
  } catch (error: unknown) {
    console.warn(
      "Browser sessionStorage is unavailable. Room sessions last until reload.",
      error instanceof DOMException && error.name === "SecurityError"
        ? "Access denied"
        : "Unexpected storage failure",
    );
    return null;
  }
}

/**
 * Builds one set of services per browser application. The admission API and
 * room lifecycle must share the same identity even when storage is blocked.
 */
export function createBrowserDependencies(
  browser: Window & typeof globalThis,
  http = new FetchAdapter(browser.fetch.bind(browser), browser.location.origin),
): AppDependencies {
  const origin = browser.location.origin;
  const identity = createRoomIdentity(roomStorage(browser));

  return {
    submitBugReport: (draft) =>
      submitBugReport(
        browser.fetch.bind(browser),
        browser.navigator.userAgent,
        draft,
      ),
    roomsApi: new RoomsApi(http, identity),
    identity,
    turnstile: new TurnstileService(browser),
    browser: {
      origin,
      clock: Date.now,
      randomId: () => browser.crypto.randomUUID(),
      later: (callback, delay) => {
        const timer = browser.setTimeout(callback, delay);
        return () => browser.clearTimeout(timer);
      },
      createSocket: (url, protocols) => new browser.WebSocket(url, protocols),
      copyText: async (text) => browser.navigator.clipboard.writeText(text),
    },
  };
}
