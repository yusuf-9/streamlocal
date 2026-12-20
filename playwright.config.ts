import { defineConfig, devices } from "@playwright/test";
import { workerDefines } from "./scripts/compiler-settings";

const origin = "http://127.0.0.1:4173";
const config = "tests/e2e/wrangler.jsonc";
const deployment = workerDefines({ config }).__STREAMLOCAL_WORKER_CONFIG__;
const workerDefine = `'__STREAMLOCAL_WORKER_CONFIG__:${deployment.replaceAll("'", "'\\''")}'`;

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  use: { ...devices["Desktop Chrome"], baseURL: origin },
  webServer: {
    command: `npm run typecheck && npm exec -- vite build --mode e2e && npm exec -- vite build --config vite.prerender.config.ts --mode e2e && node dist/e2e/prerender/prerender.js dist/e2e/client && npm exec -- wrangler d1 migrations apply CLIENT_ERRORS --local --config ${config} --persist-to dist/e2e/state && npm exec -- wrangler dev --local --config ${config} --define ${workerDefine} --ip 127.0.0.1 --port 4173 --persist-to dist/e2e/state`,
    url: origin,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
