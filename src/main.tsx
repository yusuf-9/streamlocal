import "./browser-policy";
import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import App from "./app";
import DependencyProvider from "./app/contexts/dependency.provider";
import { RoomsApi } from "./common/api/rooms";
import { FetchAdapter } from "./common/services/fetch";
import TurnstileService from "./common/services/turnstile";
import { createRoomIdentity } from "./common/services/identity";
import { browserTheme } from "./modules/theme/theme";
import { compiledPublicSettings } from "./shared/config/build-settings";
import "./style.css";

const root = document.getElementById("root");
const settings = compiledPublicSettings();
if (!root || !settings) throw new Error("Missing application configuration.");
let roomStorage: Storage | null = null;
try {
  roomStorage = window.sessionStorage;
} catch (error: unknown) {
  console.warn(
    "Browser sessionStorage is unavailable; room sessions last until reload.",
    error instanceof Error ? error.name : "Unknown error",
  );
}
const identity = createRoomIdentity(roomStorage);
const roomsApi = new RoomsApi(
  new FetchAdapter(window.fetch.bind(window), window.location.origin),
  identity,
);
const app = (
  <StrictMode>
    <DependencyProvider
      value={{
        roomsApi,
        identity,
        turnstile: new TurnstileService(window),
        browser: {
          origin: window.location.origin,
          clock: Date.now,
          randomId: () => window.crypto.randomUUID(),
          later: (callback, delay) => {
            const timer = window.setTimeout(callback, delay);
            return () => window.clearTimeout(timer);
          },
          createSocket: (url, protocols) =>
            new window.WebSocket(url, protocols),
          copyText: async (text) => window.navigator.clipboard.writeText(text),
        },
      }}
    >
      <BrowserRouter>
        <App settings={settings} theme={browserTheme(window)} />
      </BrowserRouter>
    </DependencyProvider>
  </StrictMode>
);
if (root.hasChildNodes()) hydrateRoot(root, app);
else createRoot(root).render(app);
