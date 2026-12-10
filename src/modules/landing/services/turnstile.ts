const TURNSTILE_SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/** Loads and owns the explicit Turnstile widget lifecycle. */
export default class TurnstileService {
  private scriptPromise: Promise<void> | null = null;
  private widgetId: string | null = null;

  public async challenge(
    container: HTMLElement,
    siteKey: string,
  ): Promise<string> {
    await this.loadScript();
    const turnstile = window.turnstile;
    if (!turnstile) {
      throw new Error(
        "The security check could not be loaded. Please try again.",
      );
    }

    container.classList.remove("challenge-hidden");
    container.replaceChildren();
    return new Promise<string>((resolve, reject) => {
      this.widgetId = turnstile.render(container, {
        sitekey: siteKey,
        callback: (token) => resolve(token),
        "error-callback": () =>
          reject(new Error("The security check failed. Please try again.")),
        "expired-callback": () =>
          reject(new Error("The security check expired. Please try again.")),
      });
    });
  }

  public reset(): void {
    if (this.widgetId) window.turnstile?.reset(this.widgetId);
    this.widgetId = null;
  }

  private loadScript(): Promise<void> {
    if (window.turnstile) return Promise.resolve();
    if (!this.scriptPromise) {
      this.scriptPromise = new Promise<void>((resolve, reject) => {
        const script = document.createElement("script");
        script.src = TURNSTILE_SCRIPT_URL;
        script.async = true;
        script.defer = true;
        script.onload = () => resolve();
        script.onerror = () =>
          reject(new Error("The security check could not be loaded."));
        document.head.appendChild(script);
      }).catch((error: unknown) => {
        this.scriptPromise = null;
        throw error;
      });
    }
    return this.scriptPromise;
  }
}
