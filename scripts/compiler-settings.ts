import { readFileSync } from "node:fs";
import { unstable_readConfig } from "wrangler";
import { z } from "zod";
import { parseSettings, publicSettings } from "../src/shared/config/settings";

const defaultConfig = "wrangler.jsonc";
const settingsBlock = z.record(z.string(), z.unknown());

interface DeploymentTarget {
  config?: string;
  environment?: string;
}

/**
 * Resolves application defaults and environment overrides from Wrangler.
 * Test configurations select fixture bindings and can override the same defaults.
 */
export function deploymentSettings({
  config = defaultConfig,
  environment,
}: DeploymentTarget = {}) {
  const defaults = unstable_readConfig({ config: defaultConfig, env: "" });
  const selected =
    config === defaultConfig && !environment
      ? defaults
      : unstable_readConfig({ config, env: environment ?? "" });
  const settings = parseSettings({
    ...settingsBlock.parse(defaults.vars.APP_SETTINGS),
    ...settingsBlock.parse(selected.vars.APP_SETTINGS),
  });
  const mediaBucket = selected.r2_buckets.find(
    ({ binding }) => binding === "MEDIA",
  )?.bucket_name;
  if (!mediaBucket)
    throw new Error("The MEDIA binding requires a bucket name.");

  return { settings, mediaBucket };
}

/**
 * Selects the browser harness configuration or the named Vite environment.
 */
export function buildTarget(mode: string): DeploymentTarget {
  return mode === "e2e"
    ? { config: "tests/e2e/wrangler.jsonc" }
    : { environment: process.env.CLOUDFLARE_ENV || undefined };
}

/**
 * Exposes only the approved public projection to browser and prerender builds.
 */
export function publicDefines(target: DeploymentTarget) {
  return {
    __STREAMLOCAL_PUBLIC_CONFIG__: JSON.stringify(
      publicSettings(deploymentSettings(target).settings),
    ),
  };
}

/**
 * Reads the application version from the package manifest so every browser
 * and prerender build reports the same released version.
 */
export function applicationVersion(): string {
  const manifest = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  ) as { version?: unknown };
  if (typeof manifest.version !== "string" || manifest.version.length === 0) {
    throw new Error("package.json requires a version string.");
  }
  return manifest.version;
}

/**
 * Exposes only the package version to browser and prerender builds.
 */
export function versionDefines() {
  return { __STREAMLOCAL_VERSION__: JSON.stringify(applicationVersion()) };
}

/**
 * Supplies the Worker and Durable Object with the same settings and MEDIA name.
 */
export function workerDefines(target: DeploymentTarget) {
  return {
    ...versionDefines(),
    __STREAMLOCAL_WORKER_CONFIG__: JSON.stringify(deploymentSettings(target)),
  };
}
