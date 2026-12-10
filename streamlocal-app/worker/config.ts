import { z } from "zod";
import type { Env } from "./types";

const ConfigSchema = z.object({
  APP_ENV: z.enum(["development", "production"]).default("development"),
  MAX_PARTICIPANTS: z.coerce.number().int().min(2).max(12).default(12),
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(2_147_483_648),
  ROOM_TTL_SECONDS: z.coerce.number().int().positive().default(86_400),
});

export function readConfig(env: Env) {
  const parsed = ConfigSchema.safeParse(env);
  if (!parsed.success) throw new Error("Worker configuration is invalid.");
  return parsed.data;
}

const nonEmpty = z.string().trim().min(1);

function requireValues<T extends z.ZodType>(
  schema: T,
  value: unknown,
  message: string,
): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error(message);
  return result.data;
}

export function readRealtimeSfuConfig(env: Env) {
  return requireValues(
    z.object({ appId: nonEmpty, appSecret: nonEmpty }),
    {
      appId: env.REALTIME_SFU_APP_ID,
      appSecret: env.REALTIME_SFU_APP_SECRET,
    },
    "Realtime SFU configuration is incomplete.",
  );
}

export function readTurnConfig(env: Env) {
  return requireValues(
    z.object({ keyId: nonEmpty, keySecret: nonEmpty }),
    {
      keyId: env.REALTIME_TURN_KEY_ID,
      keySecret: env.REALTIME_TURN_KEY_SECRET,
    },
    "Realtime TURN configuration is incomplete.",
  );
}

export function readR2SignerConfig(env: Env) {
  return requireValues(
    z.object({
      accountId: nonEmpty,
      bucketName: nonEmpty,
      accessKeyId: nonEmpty,
      secretAccessKey: nonEmpty,
    }),
    {
      accountId: env.R2_ACCOUNT_ID,
      bucketName: env.R2_BUCKET_NAME,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    },
    "R2 signing configuration is incomplete.",
  );
}

export function readTurnstileConfig(env: Env) {
  return requireValues(
    z.object({ secretKey: nonEmpty }),
    { secretKey: env.TURNSTILE_SECRET_KEY },
    "Turnstile configuration is incomplete.",
  );
}
