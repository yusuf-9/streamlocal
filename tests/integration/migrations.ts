import { env } from "cloudflare:workers";
import initial from "../../migrations/0001_client_errors.sql?raw";
import diagnostics from "../../migrations/0002_diagnostics.sql?raw";

/**
 * Exercise the same ordered migrations as Wrangler, optionally seeding
 * a legacy report between the two releases.
 */
export async function applyMigrations(seed?: () => Promise<void>) {
  for (const migration of [initial, diagnostics]) {
    await env.CLIENT_ERRORS.exec(
      migration.replace(/\s+/g, " ").replaceAll(";", ";\n").trim(),
    );
    if (migration === initial) await seed?.();
  }
}
