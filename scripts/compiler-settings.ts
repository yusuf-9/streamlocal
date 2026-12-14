import { unstable_readConfig } from "wrangler";
import { parseSettings, publicSettings } from "../src/shared/config/settings";

export function publicDefines(): Record<string, string> {
  const wrangler = unstable_readConfig({
    config: "wrangler.jsonc",
    env: process.env.CLOUDFLARE_ENV || undefined,
  });
  return {
    __STREAMLOCAL_PUBLIC_CONFIG__: JSON.stringify(
      publicSettings(parseSettings(wrangler.vars)),
    ),
  };
}
