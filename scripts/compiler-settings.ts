import { readFileSync } from "node:fs";
import { unstable_readConfig } from "wrangler";
import { parseSettings, publicSettings } from "../src/shared/config/settings";

interface ConfigurationSource {
  /** Reads the Wrangler vars for the selected deployment environment. */
  readConfig: (options: { config: string; env?: string }) => {
    vars?: Record<string, unknown>;
  };
  /** Reads the local Worker dotenv file used by `wrangler dev`. */
  readEnvFile: (path: string) => Record<string, string>;
}

const defaultSource: ConfigurationSource = {
  readConfig: unstable_readConfig,
  readEnvFile: readDotEnv,
};

/**
 * Projects the selected deployment's public settings into the browser bundle.
 *
 * Local builds compile the values `wrangler dev` gives the Worker: Wrangler
 * vars plus the ignored `.dev.vars` file. A named deployment
 * (`CLOUDFLARE_ENV`) compiles only its declared environment vars, because
 * Wrangler does not upload `.dev.vars`; every deployed public setting must
 * therefore live in `wrangler.jsonc`. Compiling different values makes the
 * Worker's `assertSettingsAgreement` reject every request at runtime.
 */
export function publicDefines(
  environment: NodeJS.ProcessEnv = process.env,
  source: ConfigurationSource = defaultSource,
): Record<string, string> {
  const target = environment.CLOUDFLARE_ENV || undefined;
  const configuration = source.readConfig({
    config: "wrangler.jsonc",
    env: target,
  });
  const localEnvironment = target ? {} : source.readEnvFile(".dev.vars");
  const settings = {
    ...configuration.vars,
    ...localEnvironment,
    ...environment,
  };
  return {
    __STREAMLOCAL_PUBLIC_CONFIG__: JSON.stringify(
      publicSettings(parseSettings(settings)),
    ),
  };
}

/**
 * Parses basic dotenv assignments without mutating the process environment.
 * Comments and blank lines are ignored, and surrounding single or double
 * quotes are removed from values.
 */
function readDotEnv(path: string): Record<string, string> {
  let contents: string;
  try {
    contents = readFileSync(path, "utf8");
  } catch (error: unknown) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return {};
    throw error;
  }

  return Object.fromEntries(
    contents.split(/\r?\n/).flatMap((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) return [];
      const separator = trimmed.indexOf("=");
      if (separator < 1) throw new Error("Invalid .dev.vars entry.");
      const key = trimmed.slice(0, separator).trim();
      const value = trimmed
        .slice(separator + 1)
        .trim()
        .replace(
          /^(?:"([\s\S]*)"|'([\s\S]*)')$/,
          (_, doubleQuoted: string, singleQuoted: string) =>
            doubleQuoted ?? singleQuoted,
        );
      return [[key, value]];
    }),
  );
}
