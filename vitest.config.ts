import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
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
