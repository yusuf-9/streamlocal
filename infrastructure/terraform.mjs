import process from "node:process";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { URL, pathToFileURL } from "node:url";

/**
 * Cloudflare maps a user token ID to the R2 access key and the SHA-256
 * digest of its value to the secret. Both inherit the token's full R2 scope.
 */
export function backendCredentials(token, result) {
  if (
    !token ||
    result?.status !== "active" ||
    !/^[a-f0-9]{32}$/i.test(result.id)
  ) {
    throw new Error("Cloudflare token verification failed.");
  }
  return {
    AWS_ACCESS_KEY_ID: result.id,
    AWS_SECRET_ACCESS_KEY: createHash("sha256").update(token).digest("hex"),
  };
}

async function runTerraform() {
  const file = new URL("../.env.terraform", import.meta.url);
  const token =
    process.env.CLOUDFLARE_API_TOKEN ||
    parseEnv(readFileSync(file, "utf8")).CLOUDFLARE_API_TOKEN;
  if (!token) throw new Error("Missing CLOUDFLARE_API_TOKEN.");
  const response = await globalThis.fetch(
    "https://api.cloudflare.com/client/v4/user/tokens/verify",
    {
      headers: { Authorization: `Bearer ${token}` },
      redirect: "error",
      signal: globalThis.AbortSignal.timeout(15000),
    },
  );
  if (!response.ok)
    throw new Error(
      `Cloudflare token verification failed (HTTP ${response.status}).`,
    );
  const { result } = await response.json();
  const env = {
    ...process.env,
    CLOUDFLARE_API_TOKEN: token,
    ...backendCredentials(token, result),
  };
  delete env.AWS_SESSION_TOKEN;
  const child = spawnSync("terraform", process.argv.slice(2), {
    cwd: import.meta.dirname,
    env,
    stdio: "inherit",
  });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
}

if (pathToFileURL(process.argv[1]).href === import.meta.url) {
  await runTerraform();
}
