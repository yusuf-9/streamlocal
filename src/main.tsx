import "./browser-policy";
import {
  installReporting,
  reportError,
} from "@/common/services/error-reporting";
import { FetchAdapter } from "@/common/services/fetch";
import { createRoot, hydrateRoot } from "react-dom/client";
import { createBrowserApp } from "./app/browser-app";
import "./style.css";

const http = new FetchAdapter(window.fetch.bind(window), location.origin);
installReporting(window, http);
function reactFailure(error: unknown) {
  reportError("react", error);
}
const options = {
  onCaughtError: reactFailure,
  onUncaughtError: reactFailure,
  onRecoverableError: reactFailure,
};
const root = document.getElementById("root");
if (!root) throw new Error("Missing application root.");

const app = createBrowserApp(http);
if (root.hasChildNodes()) hydrateRoot(root, app, options);
else createRoot(root, options).render(app);
