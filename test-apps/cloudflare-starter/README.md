# Cloudflare video and subtitle prototype

This prototype has two proofs of concept:

1. FFmpeg WebAssembly selects video/audio streams, segments the video without re-encoding, extracts one selected text subtitle track to WebVTT, and attaches it as a local browser subtitle track.
2. Segments are uploaded directly to a private R2 bucket. HLS playlists contain stable same-origin Worker media paths. Each media request is authorized by a per-video HttpOnly cookie, then the Worker redirects to a 90-second signed R2 GET URL so the media bytes travel directly from R2 to the browser rather than through the Worker.

The subtitle output is also uploaded as `captions.vtt` and served through the same authorization and redirect path. Image-based subtitle tracks such as PGS are shown as unavailable in this POC. The video library is retained as a prototype UI; it is not a room or account system.

## Local development

```sh
npm install
npm run dev
```

The Worker uses the configured remote R2 bucket. Add these secrets to `cloudflare-starter/.dev.vars` (ignored by git) before uploading:

```text
R2_ACCOUNT_ID=...
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
MEDIA_TOKEN_SECRET=...
```

Use a random secret value for `MEDIA_TOKEN_SECRET`. The Worker uses it to sign the per-video media access cookie. It is not sent to the browser.

## Private R2 setup

1. Keep public access disabled for the R2 bucket. `R2_PUBLIC_BASE_URL` is no longer used.
2. Create an R2 S3 API token scoped to the `streamlocal-test` bucket and set the three `R2_*` secrets above.
3. Configure the bucket's CORS policy to allow the app origin for `PUT` and `GET`, and allow `Content-Type`. Include the local Vite origin (usually `http://localhost:5173`) and the production app origin if deploying. The signed GET redirect is fetched directly from the R2 S3 endpoint, so this CORS rule is required for HLS playback.
4. Run `npm run dev`.

## Deploy

Set the same values as Worker secrets, including a strong `MEDIA_TOKEN_SECRET`, then deploy:

```sh
npx wrangler secret put R2_ACCOUNT_ID
npx wrangler secret put R2_ACCESS_KEY_ID
npx wrangler secret put R2_SECRET_ACCESS_KEY
npx wrangler secret put MEDIA_TOKEN_SECRET
npm run deploy
```

## Testing the two POCs

### Subtitle extraction

1. Load FFmpeg and select an input video with a text subtitle track.
2. Select one video, one audio, and (optionally) one text subtitle track.
3. Segment and upload. The selected subtitle is converted to `captions.vtt` without re-encoding the video.
4. Use the subtitle checkbox to turn captions on and off during local or R2 playback.

Conversion depends on the codecs included in the FFmpeg WebAssembly core. A track that FFmpeg cannot convert to WebVTT reports an error. The POC does not support image subtitles.

### Private segment access

1. Upload the generated segments.
2. Inspect the displayed playlist: initialization, segment, and subtitle paths should be same-origin `/api/videos/...` URLs, not public R2 URLs or signed R2 URLs.
3. In browser developer tools, observe a stable Worker media request returning a redirect to an R2 S3 URL with a short-lived signature. The segment response body comes directly from R2.
4. Open the stable media path in a browser without the per-video cookie; the Worker should return `403`.
5. Confirm the R2 bucket's public URL cannot retrieve the object.

The signed URL is temporary and can be seen in the viewer's network tools while it is valid. This POC tests private object access and the redirect flow; it does not prevent an authorized viewer from saving media they can play.

## Worker endpoints

- `GET /api/health` — health check.
- `POST /api/videos` — validates the upload manifest, returns signed direct-to-R2 PUT URLs and stable Worker URLs, and sets an HttpOnly per-video access cookie. Upload URL lifetime is one hour.
- `POST /api/videos/:id/progress` — saves the in-progress playlist, whose media references are stable Worker URLs.
- `POST /api/videos/:id/complete` — saves the completed playlists.
- `GET /api/videos/:id/playlist/:name` — authorizes the cookie and serves the private playlist from R2.
- `GET /api/videos/:id/media/:name` — authorizes the cookie and redirects to a 90-second signed R2 GET URL.
- `GET /api/videos` — lists saved playlist metadata for the prototype UI.

The video ID and cookie are prototype access controls, not a replacement for the participant authentication and room authorization planned for the final app.
