export interface TurnstileOptions {
  sitekey: string;
  callback: (token: string) => void;
  "error-callback": (code?: unknown) => void;
  "expired-callback": () => void;
  "timeout-callback": () => void;
}

export interface TurnstileApi {
  render: (target: HTMLElement, options: TurnstileOptions) => string;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}
