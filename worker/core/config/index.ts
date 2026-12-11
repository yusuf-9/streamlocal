import { z } from "zod";
import type { Env } from "../../types";

const ApplicationConfigSchema = z.object({
  environment: z.enum(["development", "production"]),
  maxParticipants: z.coerce.number().int().min(2).max(12),
  maxUploadBytes: z.coerce.number().int().positive(),
  roomTtlSeconds: z.coerce.number().int().positive(),
  reconnectGraceSeconds: z.coerce.number().int().positive(),
  chatMaxLength: z.coerce.number().int().min(1).max(4000),
  chatRateLimitCount: z.coerce.number().int().min(1).max(100),
  chatRateLimitWindowSeconds: z.coerce.number().int().min(1).max(3600),
  uploadStartBufferSeconds: z.coerce.number().int().positive(),
  uploadLowWatermarkSeconds: z.coerce.number().int().positive(),
  uploadResumeBufferSeconds: z.coerce.number().int().positive(),
  signedMediaUrlTtlSeconds: z.coerce.number().int().positive(),
  signedUploadUrlTtlSeconds: z.coerce.number().int().positive(),
});

const RequiredSecret = z.string().trim().min(1);
const JwtSecret = z.string().trim().min(32);

export interface ApplicationConfig {
  environment: "development" | "production";
  maxParticipants: number;
  maxUploadBytes: number;
  roomTtlSeconds: number;
  reconnectGraceSeconds: number;
  chatMaxLength: number;
  chatRateLimitCount: number;
  chatRateLimitWindowSeconds: number;
  uploadStartBufferSeconds: number;
  uploadLowWatermarkSeconds: number;
  uploadResumeBufferSeconds: number;
  signedMediaUrlTtlSeconds: number;
  signedUploadUrlTtlSeconds: number;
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
    return this.validateServiceConfig(
      z.object({ secret: JwtSecret }),
      { secret: this.env.JWT_SECRET },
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
      chatMaxLength: this.env.CHAT_MAX_LENGTH ?? "2000",
      chatRateLimitCount: this.env.CHAT_RATE_LIMIT_COUNT ?? "5",
      chatRateLimitWindowSeconds:
        this.env.CHAT_RATE_LIMIT_WINDOW_SECONDS ?? "10",
      uploadStartBufferSeconds: this.env.UPLOAD_START_BUFFER_SECONDS ?? "120",
      uploadLowWatermarkSeconds: this.env.UPLOAD_LOW_WATERMARK_SECONDS ?? "25",
      uploadResumeBufferSeconds: this.env.UPLOAD_RESUME_BUFFER_SECONDS ?? "120",
      signedMediaUrlTtlSeconds: this.env.SIGNED_MEDIA_URL_TTL_SECONDS ?? "90",
      signedUploadUrlTtlSeconds:
        this.env.SIGNED_UPLOAD_URL_TTL_SECONDS ?? "3600",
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
