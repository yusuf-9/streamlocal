import type { Settings } from "../../../src/shared/config/settings";

declare const __STREAMLOCAL_WORKER_CONFIG__: {
  settings: Settings;
  mediaBucket: string;
};

/**
 * Provides the validated Wrangler settings and bound media bucket to the Worker
 * and the Room Durable Object independently of runtime credential bindings.
 */
export function workerDeployment() {
  return __STREAMLOCAL_WORKER_CONFIG__;
}
