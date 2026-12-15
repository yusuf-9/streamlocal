import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import {
  buildTarget,
  publicDefines,
  versionDefines,
} from "./scripts/compiler-settings";

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  define: { ...publicDefines(buildTarget(mode)), ...versionDefines() },
  envPrefix: [],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    copyPublicDir: false,
    ssr: "scripts/prerender.tsx",
    outDir: mode === "e2e" ? "dist/e2e/prerender" : "dist/prerender",
    emptyOutDir: true,
  },
}));
