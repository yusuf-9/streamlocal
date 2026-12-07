# Cloudflare video segmenter

This prototype segments a selected video in the browser with FFmpeg, requests signed R2 upload URLs from the Worker, and uploads the generated HLS `init.mp4` and `.m4s` files directly to R2. After upload, the browser builds a VOD playlist from the objects' public URLs and plays it with hls.js (or native HLS).

## Local development

```bash
npm install
npm run dev
```

The local Worker requests signing credentials and connects to the configured R2 bucket. Set the secrets below before uploading. R2 writes use the remote bucket because the binding has `"remote": true`.

## R2 configuration

1. Set `R2_PUBLIC_BASE_URL` in `wrangler.jsonc` to the public R2 custom domain or `r2.dev` domain for `streamlocal-test`. The bucket must allow public reads for the uploaded object URLs to play.
2. Add these Worker secrets (use an R2 S3 API token scoped to the `streamlocal-test` bucket):

   ```bash
   npx wrangler secret put R2_ACCOUNT_ID
   npx wrangler secret put R2_ACCESS_KEY_ID
   npx wrangler secret put R2_SECRET_ACCESS_KEY
   ```

3. Configure CORS on the bucket to allow the app's origin for `PUT`, `GET`, and `HEAD`, and allow the `Content-Type` request header. For local development, include the local Vite origin (usually `http://localhost:5173`); for deployment, include the app's production origin.
4. Run locally with remote Worker bindings:

   ```bash
   npm run dev
   ```

## Deploy

Replace the `R2_PUBLIC_BASE_URL` placeholder first, then deploy:

```bash
npm run deploy
```

Wrangler will prompt for Cloudflare authentication if needed.

## Worker API

- `GET /api/health` — health check.
- `POST /api/videos` — accepts `{ "files": [{ "name": "init.mp4", "duration": 0 }, { "name": "seg_000.m4s", "duration": 4.1 }] }` and returns a video ID plus signed upload and public playback URLs. Upload URLs expire after one hour.

The Worker signs uploads using R2's S3-compatible API and Web Crypto. The uploaded objects use keys under `videos/<video-id>/`. The browser uploads directly to R2 and builds the HLS playlist after every object has uploaded; no playlist or session metadata is stored by the Worker.
