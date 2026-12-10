export interface Env {
  ASSETS: Fetcher;
  ROOMS: DurableObjectNamespace<Room>;
  MEDIA: R2Bucket;
  APP_ENV: string;
  MAX_PARTICIPANTS: string;
  MAX_UPLOAD_BYTES: string;
  ROOM_TTL_SECONDS: string;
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

export interface Room {
  fetch(request: Request): Promise<Response>;
}
