import type { Room } from "../core/rooms";

export interface Env {
  ASSETS: Fetcher;
  ROOMS: DurableObjectNamespace<Room>;
  MEDIA: R2Bucket;
  APP_ENV: "development" | "production";
  MAX_PARTICIPANTS: string;
  MAX_UPLOAD_BYTES: string;
  ROOM_TTL_SECONDS: string;
  RECONNECT_GRACE_SECONDS: string;
  CHAT_MAX_LENGTH?: string;
  CHAT_RATE_LIMIT_COUNT?: string;
  CHAT_RATE_LIMIT_WINDOW_SECONDS?: string;
  UPLOAD_START_BUFFER_SECONDS?: string;
  UPLOAD_LOW_WATERMARK_SECONDS?: string;
  UPLOAD_RESUME_BUFFER_SECONDS?: string;
  SIGNED_MEDIA_URL_TTL_SECONDS?: string;
  SIGNED_UPLOAD_URL_TTL_SECONDS?: string;
  JWT_SECRET: string;
  TURNSTILE_SITE_KEY: string;
  R2_ACCOUNT_ID?: string;
  R2_BUCKET_NAME?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  REALTIME_SFU_APP_ID?: string;
  REALTIME_SFU_APP_SECRET?: string;
  REALTIME_TURN_KEY_ID?: string;
  REALTIME_TURN_KEY_SECRET?: string;
}
