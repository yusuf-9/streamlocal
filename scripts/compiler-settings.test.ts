import { expect, test, vi } from "vitest";
import { publicDefines } from "./compiler-settings";

function decode(defines: Record<string, string>): Record<string, unknown> {
  return JSON.parse(defines.__STREAMLOCAL_PUBLIC_CONFIG__);
}

test("local builds compile the Wrangler vars and .dev.vars that wrangler dev provides", () => {
  const defines = publicDefines(
    {},
    {
      readConfig: () => ({
        vars: { APP_ENV: "development", ROOM_MAX_PARTICIPANTS: 4 },
      }),
      readEnvFile: () => ({ TURNSTILE_SITE_KEY: "local-site-key" }),
    },
  );
  expect(decode(defines)).toMatchObject({
    maxParticipants: 4,
    turnstileSiteKey: "local-site-key",
  });
});

test("named deployments ignore .dev.vars because Wrangler does not upload it", () => {
  const readEnvFile = vi.fn(() => ({ TURNSTILE_SITE_KEY: "local-site-key" }));
  const readConfig = vi.fn((options: { env?: string }) => {
    expect(options.env).toBe("production");
    return { vars: { APP_ENV: "production", ROOM_MAX_PARTICIPANTS: 6 } };
  });
  const defines = publicDefines(
    { CLOUDFLARE_ENV: "production" },
    { readConfig, readEnvFile },
  );
  expect(readEnvFile).not.toHaveBeenCalled();
  expect(decode(defines)).toMatchObject({
    maxParticipants: 6,
    turnstileSiteKey: null,
  });
});

test("only allowlisted public settings reach the browser bundle", () => {
  const defines = publicDefines(
    { JWT_SECRET: "fixture-jwt", TURNSTILE_SECRET_KEY: "fixture-secret" },
    {
      readConfig: () => ({ vars: {} }),
      readEnvFile: () => ({ JWT_SECRET: "fixture-jwt" }),
    },
  );
  expect(defines.__STREAMLOCAL_PUBLIC_CONFIG__).not.toContain("fixture-jwt");
  expect(defines.__STREAMLOCAL_PUBLIC_CONFIG__).not.toContain("fixture-secret");
});
