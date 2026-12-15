import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

import { workerDefines } from "./scripts/compiler-settings";

export default defineConfig({
  define: workerDefines({}),
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  esbuild: { jsx: "automatic" },
  test: {
    environment: "node",
    include: [
      "worker/**/*.test.ts",
      "src/**/*.test.{ts,tsx}",
      "scripts/**/*.test.ts",
    ],
  },
});
