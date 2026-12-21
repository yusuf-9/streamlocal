import process from "node:process";
import { join } from "node:path";
import { updateBindings } from "./wrangler-bindings.mjs";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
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
function updateSecrets(source, values, keys) {
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  let next = source;
  for (const name of keys) {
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
    keys.some((name) => after[name] !== values[name]) ||
    Object.keys({ ...before, ...after }).some(
      (name) => !keys.includes(name) && before[name] !== after[name],
    )
  )
    throw new Error("Unexpected environment changes.");
  return next;
}

/**
 * Synchronize the full voice pair together to avoid mixing old and new IDs.
 */
export function updateRealtime(source, values) {
  return updateSecrets(source, values, voiceKeys);
}

const mediaKeys = ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"];

/**
 * A new environment gets a private signing key once. Leave existing signing
 * keys and externally managed credential pairs untouched across repeated runs.
 */
export function updateApplicationEnv(
  source,
  { accountId, turnstileSecret, voice, media },
) {
  const existing = parseEnv(source);
  if (!/^[a-f0-9]{32}$/i.test(accountId))
    throw new Error("Invalid R2 account ID.");
  if (existing.R2_ACCOUNT_ID && existing.R2_ACCOUNT_ID !== accountId && !media)
    throw new Error("Cannot reuse media credentials across accounts.");
  const keys = ["R2_ACCOUNT_ID", "TURNSTILE_SECRET_KEY"];
  const values = {
    R2_ACCOUNT_ID: accountId,
    TURNSTILE_SECRET_KEY: turnstileSecret,
  };
  if (!existing.JWT_SECRET?.trim()) {
    keys.push("JWT_SECRET");
    values.JWT_SECRET = randomBytes(32).toString("hex");
  }
  for (const key of ["JWT_SECRET", ...mediaKeys, ...voiceKeys]) {
    const matches = source.match(
      new RegExp("^[ \t]*(?:export[ \t]+)?" + key + "[ \t]*=", "gm"),
    );
    if (matches?.length > 1) throw new Error("Duplicate " + key);
  }
  let next = updateSecrets(source, values, keys);
  if (voice) next = updateRealtime(next, voice);
  if (media) next = updateSecrets(next, media, mediaKeys);
  const parsed = parseEnv(next);
  const missing = [...mediaKeys, ...voiceKeys].filter(
    (k) => !parsed[k]?.trim(),
  );
  if (missing.length)
    throw new Error("Missing external credentials: " + missing.join(", "));
  return next;
}

/**
 * Match the account and environment before accepting secrets. Read the
 * widget directly from state so production needs no extra secret output.
 */
export function applicationSettings(state, environment) {
  const development = environment === "development";
  const attributes = (type, name) =>
    state.resources.find(
      (r) =>
        !r.module && r.mode === "managed" && r.type === type && r.name === name,
    )?.instances[0]?.attributes;
  const database = attributes("cloudflare_d1_database", "errors");
  const bucket = attributes("cloudflare_r2_bucket", "media");
  const widget = attributes("cloudflare_turnstile_widget", "app");
  const outputs = state.outputs;
  const voice = outputs.realtime_credentials?.value;
  const media = outputs.media_credentials?.value;
  if (
    database?.name !== "streamlocal-errors-" + environment ||
    bucket?.name !== (development ? "streamlocal-test" : "streamlocal-prod") ||
    widget?.name !== (development ? "streamlocal-dev" : "streamlocal-prod") ||
    bucket.account_id !== database.account_id ||
    widget.account_id !== database.account_id ||
    widget.sitekey !== outputs.turnstile_site_key?.value ||
    database.uuid !== outputs.client_errors_database_id?.value
  )
    throw new Error("Wrong or incomplete Terraform state for " + environment);
  if (
    !voice &&
    (!development ||
      attributes("cloudflare_calls_sfu_app", "voice") ||
      attributes("cloudflare_calls_turn_app", "voice"))
  )
    throw new Error("Missing managed Realtime credentials.");
  if (!media && attributes("cloudflare_account_token", "media"))
    throw new Error("Missing managed media credentials.");
  return {
    accountId: database.account_id,
    turnstileSecret: widget.secret,
    voice,
    media,
    siteKey: widget.sitekey,
    databaseId: database.uuid,
  };
}

/**
 * Cloudflare provider 5.30.0 stores the generated SFU identifier as uid,
 * but its read and delete operations require app_id. Only fill that missing
 * field for the selected environment's app. Never override another ID.
 */
export function normalizeSfuId(state, environment = "production") {
  const resource = state.resources.find(
    (r) =>
      !r.module &&
      r.mode === "managed" &&
      r.type === "cloudflare_calls_sfu_app" &&
      r.name === "voice",
  );
  if (!resource || resource.instances.length === 0) return false;
  const attributes = resource.instances[0]?.attributes;
  if (
    resource.instances.length !== 1 ||
    attributes?.name !==
      (environment === "development"
        ? "streamlocal-dev"
        : "streamlocal-prod") ||
    state.outputs?.realtime_credentials?.value?.REALTIME_SFU_APP_ID !==
      attributes.uid ||
    !/^[0-9a-f]{32}$/i.test(attributes.uid) ||
    (attributes.app_id != null && attributes.app_id !== attributes.uid)
  )
    throw new Error("SFU identity mismatch. Inspect the selected state.");
  if (attributes.app_id === attributes.uid) return false;
  attributes.app_id = attributes.uid;
  return true;
}

/**
 * Keep state in memory and let Terraform enforce backend locking and lineage
 * checks. Never force a write if the remote state changes during the repair.
 */
function readSettings(env, environment) {
  const options = {
    cwd: import.meta.dirname,
    env,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  };
  const pull = spawnSync("terraform", ["state", "pull"], options);
  if (pull.status !== 0) throw new Error("Failed to read Terraform state.");
  const state = JSON.parse(pull.stdout);
  const settings = applicationSettings(state, environment);
  if (!normalizeSfuId(state, environment)) return settings;
  state.serial += 1;
  const write = spawnSync("terraform", ["state", "push", "-"], {
    ...options,
    input: JSON.stringify(state),
  });
  if (write.status !== 0)
    throw new Error(
      "Failed to save SFU lookup ID. Inspect remote state before retrying.",
    );
  return settings;
}

/**
 * Validate the selected state and both edits before replacing either file.
 * Only public values are ever passed to the Wrangler configuration editor.
 */
function syncEnvironment(env, environment) {
  const settings = readSettings(env, environment);
  const development = environment === "development";
  const name = development ? ".dev.vars" : ".env.production";
  const file = new URL("../" + name, import.meta.url);
  const source = existsSync(file) ? readFileSync(file, "utf8") : "";
  const next = updateApplicationEnv(source, settings);
  if (parseEnv(next).R2_ACCESS_KEY_ID === env.AWS_ACCESS_KEY_ID)
    throw new Error(
      "The Terraform token cannot be used for application media.",
    );
  const config = new URL("../wrangler.jsonc", import.meta.url);
  const original = readFileSync(config, "utf8");
  const bindings = updateBindings(
    original,
    environment,
    settings.databaseId,
    settings.siteKey,
  );
  const directory = mkdtempSync(
    new URL("../.env.terraform.tmp-", import.meta.url),
  );
  try {
    const temporary = join(directory, "credentials");
    writeFileSync(temporary, next, { mode: 0o600, flag: "wx" });
    if (bindings !== original) {
      const publicFile = join(directory, "wrangler.jsonc");
      writeFileSync(publicFile, bindings);
      renameSync(publicFile, config);
    }
    renameSync(temporary, file);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  process.stdout.write(
    `Synchronized ${name} and ${environment} Wrangler bindings.\n`,
  );
}

function runCommand(args, env, stdout = "inherit") {
  const child = spawnSync("terraform", args, {
    cwd: import.meta.dirname,
    env,
    stdio: ["inherit", stdout, "inherit"],
  });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
  return child.status === 0;
}

/**
 * Select the backend key and CLI inputs together. Each environment caches
 * its own backend metadata even when both run from the same checkout.
 */
export function selectTarget(args) {
  const named = ["development", "production"].includes(args[0]);
  const environment = named ? args[0] : "production";
  const [command, ...flags] = named ? args.slice(1) : args;
  if (!command) throw new Error("Specify a Terraform command.");
  const init = [
    "init",
    "-reconfigure",
    "-backend-config=backend.hcl",
    "-backend-config=key=" + environment + "/terraform.tfstate",
  ];
  const commandArgs = [command, ...flags];
  if (["plan", "apply", "destroy", "refresh"].includes(command)) {
    commandArgs.push("-var=environment=" + environment);
  }
  return { environment, init, commandArgs };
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
  const { environment, init, commandArgs } = selectTarget(
    process.argv.slice(2),
  );
  const [command, ...flags] = commandArgs;
  env.TF_DATA_DIR = join(import.meta.dirname, ".terraform", environment);
  env.TF_WORKSPACE = "default";
  // Reserve stdout for the requested command, including machine-readable output.
  if (!runCommand(init, env, 2) || command === "init") return;
  if (command === "sync-realtime" || command === "sync")
    return syncEnvironment(env, environment);
  if (!runCommand(commandArgs, env)) return;
  if (
    command === "apply" &&
    !flags.some((flag) => ["-destroy", "-help", "--help"].includes(flag))
  ) {
    syncEnvironment(env, environment);
  }
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  await runTerraform();
}
