import type { FetchAdapter } from "@/common/services/fetch";
import { StrictMode } from "react";
import { BrowserRouter } from "react-router";
import { browserTheme } from "@/modules/theme/theme";
import { compiledPublicSettings } from "@/shared/config/build-settings";
import { createBrowserDependencies } from "./browser-dependencies";
import DependencyProvider from "./contexts/dependency.provider";
import App from "./index";

/**
 * Compose the browser tree before React renders so StrictMode and route
 * changes reuse one set of services. Prerendering mounts App directly
 * under its static router and never needs a browser runtime.
 */
export function createBrowserApp(http: FetchAdapter) {
  const settings = compiledPublicSettings();
  if (!settings) throw new Error("Missing application configuration.");

  return (
    <StrictMode>
      <DependencyProvider value={createBrowserDependencies(window, http)}>
        <BrowserRouter>
          <App settings={settings} theme={browserTheme(window)} />
        </BrowserRouter>
      </DependencyProvider>
    </StrictMode>
  );
}
