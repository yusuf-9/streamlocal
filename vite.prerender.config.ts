import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { publicDefines } from "./scripts/compiler-settings";

export default defineConfig({
  plugins: [react()],
  define: publicDefines(),
  envPrefix: [],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    ssr: "scripts/prerender.tsx",
    outDir: "dist/prerender",
    emptyOutDir: true,
  },
});
