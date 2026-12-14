import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import App from "./app";
import DependencyProvider from "./app/contexts/dependency.provider";
import { RoomsApi } from "./common/api/rooms";
import { FetchAdapter } from "./common/services/fetch";
import { createRoomIdentity } from "./common/services/identity";
import { browserTheme } from "./modules/theme/theme";
import { compiledPublicSettings } from "./shared/config/build-settings";
import "./style.css";

const root = document.getElementById("root");
const settings = compiledPublicSettings();
if (!root || !settings) throw new Error("Missing application configuration.");
const identity = createRoomIdentity();
const roomsApi = new RoomsApi(
  new FetchAdapter(window.fetch.bind(window), window.location.origin),
  identity,
);
const app = (
  <StrictMode>
    <DependencyProvider value={{ roomsApi, identity }}>
      <BrowserRouter>
        <App settings={settings} theme={browserTheme(window)} />
      </BrowserRouter>
    </DependencyProvider>
  </StrictMode>
);
if (root.hasChildNodes()) hydrateRoot(root, app);
else createRoot(root).render(app);
