import { spawnSync } from "node:child_process";
import { error } from "node:console";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { parseEnv } from "node:util";

/**
 * Validates every credential in the template before building or deploying.
 * Return only template keys so unrelated dotenv entries cannot become secrets.
 */
function loadSecrets() {
  const expected = Object.keys(
    parseEnv(readFileSync(".dev.vars.example", "utf8")),
  );
  if (expected.length === 0)
    throw new Error(".dev.vars.example contains no credential names.");

  const production = parseEnv(readFileSync(".env.production", "utf8"));
  const missing = expected.filter((name) => !production[name]?.trim());
  if (missing.length > 0)
    throw new Error(
      `Missing or empty in .env.production: ${missing.join(", ")}`,
    );

  const trailingWhitespace = expected.filter(
    (name) => production[name] !== production[name].trimEnd(),
  );
  if (trailingWhitespace.length > 0)
    throw new Error(
      `Trailing whitespace in .env.production: ${trailingWhitespace.join(", ")}`,
    );

  return Object.fromEntries(expected.map((name) => [name, production[name]]));
}

/**
 * Runs a command without interpolating secret values into arguments or a shell.
 */
function run(command, args, env, input) {
  const result = spawnSync(command, args, {
    env,
    input,
    stdio: [input === undefined ? "inherit" : "pipe", "inherit", "inherit"],
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${command} ${args.join(" ")} failed.`);
}

/**
 * Uploads code and secrets together when there is no existing Worker.
 * The private JSON file preserves literal values and is removed on exit.
 */
function deployWithSecrets(secrets, env) {
  const directory = mkdtempSync(join(tmpdir(), "streamlocal-secrets-"));
  try {
    const file = join(directory, "secrets.json");
    writeFileSync(file, JSON.stringify(secrets), { mode: 0o600, flag: "wx" });
    run("wrangler", ["deploy", "--secrets-file", file], env);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

try {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--first-deploy"))
    throw new Error("Usage: npm run deploy:load-envs [-- --first-deploy]");

  const secrets = loadSecrets();
  const deployEnv = { ...process.env };
  delete deployEnv.CLOUDFLARE_ENV;

  run("npm", ["run", "build"], { ...deployEnv, CLOUDFLARE_ENV: "production" });

  if (args[0] === "--first-deploy") {
    deployWithSecrets(secrets, deployEnv);
  } else {
    for (const [name, value] of Object.entries(secrets)) {
      run(
        "wrangler",
        [
          "secret",
          "put",
          name,
          "--config",
          "wrangler.jsonc",
          "--env",
          "production",
        ],
        deployEnv,
        value,
      );
    }
    run("wrangler", ["deploy"], deployEnv);
  }
} catch (failure) {
  error(
    failure instanceof Error
      ? failure.message
      : "Production deployment failed.",
  );
  process.exitCode = 1;
}
