import { CHALLENGE_MESSAGES as challengeMessages } from "@/shared/contracts/http";
import type { TurnstileApi } from "./turnstile.types";

type TurnstileWindow = Pick<
  Window,
  "document" | "setTimeout" | "clearTimeout"
> & { turnstile?: TurnstileApi };

const TURNSTILE_SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

const SCRIPT_TIMEOUT_MS = 10_000;
const WIDGET_TIMEOUT_MS = 300_000;

/**
 * Map documented widget callbacks without retaining the raw provider value.
 * https://developers.cloudflare.com/turnstile/troubleshooting/client-side-errors/error-codes/
 */
function challengeReason(code: unknown): keyof typeof challengeMessages {
  switch (code) {
    case "110100":
    case "110110":
    case "110200":
    case "400020":
    case "400021":
    case "400070":
      return "configuration";
    case "110600":
    case "110620":
      return "timeout";
    case "200500":
      return "unavailable";
    case "200100":
      return "clock";
    default:
      return "rejected";
  }
}

/**
 * Represents expected widget outcomes with client-owned, safe display copy.
 * Unexpected provider errors propagate to the admission error boundary.
 */
export class AdmissionChallengeError extends Error {
  constructor(
    readonly kind: keyof typeof challengeMessages,
    options?: ErrorOptions,
  ) {
    super(challengeMessages[kind], options);
    this.name = "AdmissionChallengeError";
  }
}

/**
 * Loads the provider script on demand and owns one widget per admission
 * attempt. Abort removes the widget even if its callbacks arrive later.
 */
export default class TurnstileService {
  private scriptPromise: Promise<void> | null = null;

  constructor(private readonly browser: TurnstileWindow) {}

  /**
   * Resolves the response from a fresh widget. Once the attempt settles, the
   * widget is removed so a subsequent admission receives a new challenge.
   */
  async challenge(
    container: HTMLElement,
    siteKey: string,
    signal: AbortSignal,
  ): Promise<string> {
    await this.loadScript();
    signal.throwIfAborted();
    const turnstile = this.browser.turnstile;
    if (!turnstile) throw new AdmissionChallengeError("unavailable");

    let widget: string | undefined;
    let cancel: (() => void) | undefined;
    let timer: number | undefined;
    let result: { token: string } | { cause: unknown };
    let cleanupFailure: { cause: unknown } | undefined;
    try {
      const token = await new Promise<string>((resolve, reject) => {
        cancel = () => reject(signal.reason);
        signal.addEventListener("abort", cancel, { once: true });
        const timeout = () => reject(new AdmissionChallengeError("timeout"));
        timer = this.browser.setTimeout(timeout, WIDGET_TIMEOUT_MS);
        widget = turnstile.render(container, {
          sitekey: siteKey,
          callback: resolve,
          "error-callback": (code) =>
            reject(new AdmissionChallengeError(challengeReason(code))),
          "expired-callback": () =>
            reject(new AdmissionChallengeError("expired")),
          "timeout-callback": timeout,
        });
      });
      result = { token };
    } catch (cause: unknown) {
      result = { cause };
    } finally {
      if (cancel) signal.removeEventListener("abort", cancel);
      if (timer !== undefined) this.browser.clearTimeout(timer);
      if (widget !== undefined) {
        try {
          turnstile.remove(widget);
        } catch (cause: unknown) {
          container.replaceChildren();
          cleanupFailure = { cause };
        }
      }
    }
    if (cleanupFailure) {
      if ("cause" in result)
        throw new AggregateError(
          [result.cause, cleanupFailure.cause],
          "The challenge and widget cleanup failed.",
        );
      throw new AdmissionChallengeError("cleanup", cleanupFailure);
    }
    if ("cause" in result) throw result.cause;
    return result.token;
  }

  /**
   * Shares the script load between forms without sharing widgets or tokens.
   * A failed download removes the script and permits a future attempt.
   */
  private loadScript(): Promise<void> {
    if (this.browser.turnstile) return Promise.resolve();
    if (this.scriptPromise) return this.scriptPromise;
    const document = this.browser.document;
    const script = document.createElement("script");
    this.scriptPromise = new Promise<void>((resolve, reject) => {
      const timer = this.browser.setTimeout(
        () => finish("timeout"),
        SCRIPT_TIMEOUT_MS,
      );
      const finish = (failure?: "timeout" | "unavailable") => {
        this.browser.clearTimeout(timer);
        script.onload = null;
        script.onerror = null;
        if (!failure) resolve();
        else {
          script.remove();
          reject(new AdmissionChallengeError(failure));
        }
      };
      script.src = TURNSTILE_SCRIPT_URL;
      script.async = true;
      script.onload = () => finish();
      script.onerror = () => finish("unavailable");
      document.head.append(script);
    }).catch((error: unknown) => {
      this.scriptPromise = null;
      throw error;
    });
    return this.scriptPromise;
  }
}
