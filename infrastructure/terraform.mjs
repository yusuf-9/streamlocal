import process from "node:process";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  readFileSync,
  existsSync,
  mkdtempSync,
  writeFileSync,
  renameSync,
  rmSync,
} from "node:fs";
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

const voiceKeys = [
  "REALTIME_SFU_APP_ID",
  "REALTIME_SFU_APP_SECRET",
  "REALTIME_TURN_KEY_ID",
  "REALTIME_TURN_KEY_SECRET",
];

/**
 * Keep comments and unrelated secrets intact. Reject malformed credentials
 * before writing anything, including values that could add dotenv entries.
 */
export function updateRealtime(source, values) {
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  let next = source;
  for (const name of voiceKeys) {
    const value = values?.[name];
    if (typeof value !== "string" || !/^[A-Za-z0-9_+.=/~-]+$/.test(value))
      throw new Error("Invalid " + name);
    const pattern = new RegExp(
      "^[ \\t]*(?:export[ \\t]+)?" + name + "[ \\t]*=[^\\r\\n]*",
      "gm",
    );
    const count = next.match(pattern)?.length ?? 0;
    if (count > 1) throw new Error("Duplicate " + name);
    const line = name + "=" + value;
    if (count) next = next.replace(pattern, line);
    else next += (next && !next.endsWith("\n") ? newline : "") + line + newline;
  }
  const before = parseEnv(source),
    after = parseEnv(next);
  if (
    voiceKeys.some((name) => after[name] !== values[name]) ||
    Object.keys({ ...before, ...after }).some(
      (name) => !voiceKeys.includes(name) && before[name] !== after[name],
    )
  )
    throw new Error("Unexpected production environment changes.");
  return next;
}

/**
 * Cloudflare provider 5.30.0 stores the generated SFU identifier as uid,
 * but its read and delete operations require app_id. Only fill that missing
 * field for this stack's single production app. Never override another ID.
 */
export function normalizeSfuId(state) {
  const resource = state.resources.find(
    (r) =>
      !r.module &&
      r.mode === "managed" &&
      r.type === "cloudflare_calls_sfu_app" &&
      r.name === "voice",
  );
  if (!resource) return false;
  const attributes = resource.instances[0]?.attributes;
  if (
    resource.instances.length !== 1 ||
    attributes?.name !== "streamlocal-prod" ||
    state.outputs?.realtime_credentials?.value?.REALTIME_SFU_APP_ID !==
      attributes.uid ||
    !/^[0-9a-f]{32}$/i.test(attributes.uid) ||
    (attributes.app_id != null && attributes.app_id !== attributes.uid)
  )
    throw new Error("SFU identity mismatch. Inspect the production state.");
  if (attributes.app_id === attributes.uid) return false;
  attributes.app_id = attributes.uid;
  return true;
}

/**
 * Keep state in memory and let Terraform enforce backend locking and lineage
 * checks. Never force a write if the remote state changes during the repair.
 */
function readRealtimeCredentials(env) {
  const options = {
    cwd: import.meta.dirname,
    env,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  };
  const pull = spawnSync("terraform", ["state", "pull"], options);
  if (pull.status !== 0) throw new Error("Failed to read Terraform state.");
  const state = JSON.parse(pull.stdout);
  const credentials = state.outputs?.realtime_credentials?.value;
  if (!normalizeSfuId(state)) return credentials;
  state.serial += 1;
  const write = spawnSync("terraform", ["state", "push", "-"], {
    ...options,
    input: JSON.stringify(state),
  });
  if (write.status !== 0)
    throw new Error(
      "Failed to save SFU lookup ID. Inspect remote state before retrying.",
    );
  return credentials;
}

/**
 * Capture sensitive output through a pipe. A failed read or validation leaves
 * production unchanged. Rename a private file on the same filesystem atomically.
 */
function syncRealtime(env) {
  const values = readRealtimeCredentials(env);
  const file = new URL("../.env.production", import.meta.url);
  const next = updateRealtime(
    existsSync(file) ? readFileSync(file, "utf8") : "",
    values,
  );
  const directory = mkdtempSync(
    new URL("../.env.terraform.tmp-", import.meta.url),
  );
  try {
    const temporary = directory + "/production";
    writeFileSync(temporary, next, { mode: 0o600, flag: "wx" });
    renameSync(temporary, file);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  process.stdout.write(
    "Synchronized four Realtime credentials in .env.production.\n",
  );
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
  if (process.argv[2] === "sync-realtime") return syncRealtime(env);
  const child = spawnSync("terraform", process.argv.slice(2), {
    cwd: import.meta.dirname,
    env,
    stdio: "inherit",
  });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
  if (
    child.status === 0 &&
    process.argv[2] === "apply" &&
    !process.argv.includes("-destroy") &&
    !process.argv.includes("-help") &&
    !process.argv.includes("--help")
  )
    syncRealtime(env);
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  await runTerraform();
}
