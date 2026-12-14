import { readFileSync } from "node:fs";
import { parseSettings, publicSettings } from "../src/shared/config/settings";

/**
 * Loads local Worker settings from the same ignored dotenv file Wrangler uses.
 * Only the shared allowlist is compiled into the browser bundle.
 */
export function publicDefines(
  environment: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const localEnvironment = readDotEnv(".dev.vars");
  const settings = { ...localEnvironment, ...environment };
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
