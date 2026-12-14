import { z } from "zod";
import {
  assertSettingsAgreement,
  parseSettings,
  type PublicSettings,
  type Settings,
} from "../../../src/shared/config/settings";

const RequiredSecret = z.string().trim().min(1);
const JwtSecret = z
  .string()
  .refine(
    (value) =>
      value === value.trim() &&
      new TextEncoder().encode(value).byteLength >= 32,
  );

interface PrivateConfigBindings extends Record<string, unknown> {
  JWT_SECRET?: string;
  REALTIME_SFU_APP_ID?: string;
  REALTIME_SFU_APP_SECRET?: string;
  REALTIME_TURN_KEY_ID?: string;
  REALTIME_TURN_KEY_SECRET?: string;
  TURNSTILE_SECRET_KEY?: string;
  R2_ACCOUNT_ID?: string;
  R2_BUCKET_NAME?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
}

export interface JwtConfig {
  secret: string;
}

export interface RealtimeSfuConfig {
  appId: string;
  appSecret: string;
}

export interface TurnConfig {
  keyId: string;
  keySecret: string;
}

export interface TurnstileConfig {
  secretKey: string;
  siteKey?: string;
}

export interface R2SignerConfig {
  accountId: string;
  bucketName: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** Validates Worker bindings once, then exposes grouped app and service configuration. */
export default class Config {
  public readonly app: Settings;
  public readonly jwt: JwtConfig;

  constructor(
    private readonly env: PrivateConfigBindings,
    expected?: PublicSettings,
  ) {
    this.app = parseSettings(env);
    if (expected) assertSettingsAgreement(this.app, expected);
    this.jwt = this.validateJwtConfig();
  }

  public getRealtimeSfuConfig(): RealtimeSfuConfig {
    return this.validateServiceConfig(
      z.object({ appId: RequiredSecret, appSecret: RequiredSecret }),
      {
        appId: this.env.REALTIME_SFU_APP_ID,
        appSecret: this.env.REALTIME_SFU_APP_SECRET,
      },
      "Realtime SFU configuration is incomplete.",
    );
  }

  public getTurnConfig(): TurnConfig {
    return this.validateServiceConfig(
      z.object({ keyId: RequiredSecret, keySecret: RequiredSecret }),
      {
        keyId: this.env.REALTIME_TURN_KEY_ID,
        keySecret: this.env.REALTIME_TURN_KEY_SECRET,
      },
      "Realtime TURN configuration is incomplete.",
    );
  }

  public getTurnstileConfig(): TurnstileConfig {
    return this.validateServiceConfig(
      z.object({ secretKey: RequiredSecret }),
      { secretKey: this.env.TURNSTILE_SECRET_KEY },
      "Turnstile configuration is incomplete.",
    );
  }

  public getR2SignerConfig(): R2SignerConfig {
    return this.validateServiceConfig(
      z.object({
        accountId: RequiredSecret,
        bucketName: RequiredSecret,
        accessKeyId: RequiredSecret,
        secretAccessKey: RequiredSecret,
      }),
      {
        accountId: this.env.R2_ACCOUNT_ID,
        bucketName: this.env.R2_BUCKET_NAME,
        accessKeyId: this.env.R2_ACCESS_KEY_ID,
        secretAccessKey: this.env.R2_SECRET_ACCESS_KEY,
      },
      "R2 signing configuration is incomplete.",
    );
  }

  private validateJwtConfig(): JwtConfig {
    return this.validateServiceConfig(
      z.object({ secret: JwtSecret }),
      { secret: this.env.JWT_SECRET },
      "JWT configuration is incomplete. Set JWT_SECRET for this environment.",
    );
  }

  private validateServiceConfig<T extends z.ZodType>(
    schema: T,
    input: unknown,
    message: string,
  ): z.infer<T> {
    const result = schema.safeParse(input);
    if (!result.success) throw new Error(message);
    return result.data;
  }
}
