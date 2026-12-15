import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { unstable_readConfig } from "wrangler";
import {
  applicationVersion,
  workerDefines,
  publicDefines,
  versionDefines,
} from "./compiler-settings";

test("the selected environment overrides the default values in Wrangler", () => {
  const options = { environment: "production" };
  const production = unstable_readConfig({
    config: "wrangler.jsonc",
    env: options.environment,
  });
  const mediaBucket = production.r2_buckets.find(
    ({ binding }) => binding === "MEDIA",
  )?.bucket_name;
  expect(mediaBucket).toBeTruthy();
  const worker = JSON.parse(
    workerDefines(options).__STREAMLOCAL_WORKER_CONFIG__,
  );
  const browser = JSON.parse(
    publicDefines(options).__STREAMLOCAL_PUBLIC_CONFIG__,
  );

  expect(worker).toMatchObject({
    settings: {
      environment: "production",
      maxParticipants: 20,
      signedMediaUrlTtlSeconds: 90,
    },
    mediaBucket,
  });
  expect(browser).toMatchObject({ maxParticipants: 20 });
  expect(browser).not.toHaveProperty("signedMediaUrlTtlSeconds");
  expect(browser).not.toHaveProperty("mediaBucket");
});

test("browser fixtures use their own site key and R2 binding", () => {
  const options = { config: "tests/e2e/wrangler.jsonc" };
  expect(
    JSON.parse(publicDefines(options).__STREAMLOCAL_PUBLIC_CONFIG__),
  ).toMatchObject({
    turnstileSiteKey: "local-browser-fixture",
  });
  expect(
    JSON.parse(workerDefines(options).__STREAMLOCAL_WORKER_CONFIG__),
  ).toMatchObject({
    mediaBucket: "streamlocal-browser-test",
  });
});

test("builds expose the version declared in package.json", () => {
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));
  expect(applicationVersion()).toBe(manifest.version);
  expect(JSON.parse(versionDefines().__STREAMLOCAL_VERSION__)).toBe(
    manifest.version,
  );
});

test("shell settings do not override Wrangler defaults or select a fixture environment", () => {
  vi.stubEnv("ROOM_MAX_PARTICIPANTS", "99");
  vi.stubEnv("CLOUDFLARE_ENV", "production");
  try {
    const options = { config: "tests/integration/wrangler.jsonc" };
    const worker = JSON.parse(
      workerDefines(options).__STREAMLOCAL_WORKER_CONFIG__,
    );
    expect(worker).toMatchObject({
      settings: { environment: "development", maxParticipants: 3 },
      mediaBucket: "streamlocal-test-local",
    });
  } finally {
    vi.unstubAllEnvs();
  }
});
