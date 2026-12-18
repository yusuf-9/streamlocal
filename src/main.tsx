import "./browser-policy";
import { createRoot, hydrateRoot } from "react-dom/client";
import { createBrowserApp } from "./app/browser-app";
import "./style.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root.");

const app = createBrowserApp();
if (root.hasChildNodes()) hydrateRoot(root, app);
else createRoot(root).render(app);
