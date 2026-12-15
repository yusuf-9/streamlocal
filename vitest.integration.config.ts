import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

import { workerDefines } from "./scripts/compiler-settings";

const config = "tests/integration/wrangler.jsonc";

export default defineConfig({
  define: workerDefines({ config }),
  plugins: [
    cloudflareTest({
      wrangler: { configPath: config },
      remoteBindings: false,
    }),
  ],
  test: {
    include: ["tests/integration/**/*.test.ts"],
    setupFiles: ["./tests/integration/setup.ts"],
  },
});
