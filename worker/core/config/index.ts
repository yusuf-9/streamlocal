import { z } from "zod";
import type { Env } from "../../types";

const ApplicationConfigSchema = z.object({
  environment: z.enum(["development", "production"]).default("development"),
  maxParticipants: z.coerce.number().int().min(2).max(12).default(12),
  maxUploadBytes: z.coerce.number().int().positive().default(2_147_483_648),
  roomTtlSeconds: z.coerce.number().int().positive().default(86_400),
  reconnectGraceSeconds: z.coerce.number().int().positive().default(120),
});

const RequiredSecret = z.string().trim().min(1);
const JwtSecret = z.string().trim().min(32);

/**
 * Local development only. Production deployments must provide JWT_SECRET as a
 * Worker secret; the fallback is never used when APP_ENV is "production".
 */
const DEVELOPMENT_JWT_SECRET =
  "streamlocal-development-jwt-secret-no-production-use";

export interface ApplicationConfig {
  environment: "development" | "production";
  maxParticipants: number;
  maxUploadBytes: number;
  roomTtlSeconds: number;
  reconnectGraceSeconds: number;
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
  public readonly app: ApplicationConfig;
  public readonly jwt: JwtConfig;

  constructor(private readonly env: Env) {
    this.app = this.validateApplicationConfig();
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

  public getTurnstileSiteKey(): string | undefined {
    return this.env.TURNSTILE_SITE_KEY?.trim() || undefined;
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
    const configured = this.env.JWT_SECRET?.trim();
    const secret =
      configured ||
      (this.app.environment === "development" ? DEVELOPMENT_JWT_SECRET : "");

    return this.validateServiceConfig(
      z.object({ secret: JwtSecret }),
      { secret },
      "JWT configuration is incomplete. Set JWT_SECRET for this environment.",
    );
  }

  private validateApplicationConfig(): ApplicationConfig {
    const result = ApplicationConfigSchema.safeParse({
      environment: this.env.APP_ENV,
      maxParticipants: this.env.MAX_PARTICIPANTS,
      maxUploadBytes: this.env.MAX_UPLOAD_BYTES,
      roomTtlSeconds: this.env.ROOM_TTL_SECONDS,
      reconnectGraceSeconds: this.env.RECONNECT_GRACE_SECONDS,
    });
    if (!result.success) {
      throw new Error("Worker application configuration is invalid.");
    }
    return result.data;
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
