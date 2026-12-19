# Streamlocal

Streamlocal is an open-source browser watch party for local video. Create a temporary room, share its invitation and use voice or chat while the host uploads one file. FFmpeg runs in the host’s browser and copies streams without transcoding. HLS.js plays the result via Media Source Extensions. A browser must support the selected codecs. Native HLS fallback is unavailable. Keep the host tab in the foreground. Memory pressure can interrupt processing even below the configured file limit.

The React client and TypeScript Worker share Zod contracts. Each room uses one SQLite Durable Object for membership, chat and synchronization over WebSockets. Private R2 holds media. Cloudflare Turnstile gates admission, and Realtime SFU and TURN carry voice.

## Local development

Install Node 24.24.0 using `.nvmrc`. The supported toolchain range is Node 22.19 through 22.x or Node 24 and later.

```sh
npm ci
npx playwright install chromium
# For interactive rooms, configure development resources below first.
npm run dev
```

Run the quality gates locally with `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, and `npm run format:check`. The aggregate test runs `test:unit`, `test:integration`, and `test:e2e`. Integration tests use disposable local Workers, Durable Objects, SQLite and R2. Browser tests start a loopback preview and create isolated contexts. Tests do not need provider credentials. The pre-commit hook enforces formatting on every branch and also runs lint, type checking and tests on `main`.

Use `npm run preview` to check the generated public HTML and room shell after a build. A preview build excludes `.dev.vars` files from its output. Requests at the secured HTTP boundaries require a configured Worker JWT secret.

## Configuration

The top-level `vars.APP_SETTINGS` in [wrangler.jsonc](wrangler.jsonc) define the application defaults. To change a setting for one environment, add that key to `env.development.vars.APP_SETTINGS` or `env.production.vars.APP_SETTINGS`. For example, add `"ROOM_MAX_PARTICIPANTS": 10` to `env.development.vars.APP_SETTINGS` to allow 10 participants locally. Use `TURNSTILE_SITE_KEY` from the widget for each environment.

The application build merges the selected environment's overrides with the defaults. The browser receives the public settings it uses, and the Worker and Room Durable Object use the same validated configuration. Rebuild and redeploy after changes. Use `.dev.vars` for local credentials and Worker Secrets for production credentials.

| Setting                               |    Default |
| ------------------------------------- | ---------: |
| `ROOM_MAX_PARTICIPANTS`               |         20 |
| `ROOM_TTL_SECONDS`                    |      86400 |
| `PARTICIPANT_RECONNECT_GRACE_SECONDS` |        120 |
| `CHAT_MAX_MESSAGE_LENGTH`             |       2000 |
| `WS_REQUEST_TIMEOUT_MS`               |      15000 |
| `VIDEO_MAX_FILE_SIZE_BYTES`           | 2000000000 |
| `VIDEO_SEGMENT_DURATION_SECONDS`      |          6 |
| `VIDEO_INITIAL_BUFFER_SECONDS`        |         60 |
| `VIDEO_UPLOAD_CONCURRENCY`            |          4 |
| `VIDEO_UPLOAD_MAX_RETRIES`            |          3 |
| `PLAYBACK_REPORT_INTERVAL_SECONDS`    |          5 |
| `R2_UPLOAD_URL_TTL_SECONDS`           |        300 |
| `R2_MEDIA_URL_TTL_SECONDS`            |         90 |
| `VOICE_TURN_CREDENTIAL_TTL_SECONDS`   |      86400 |
| `VOICE_MAX_RECOVERY_ATTEMPTS`         |          3 |
| `VOICE_RECOVERY_INTERVAL_MS`          |       2000 |
| `VOICE_ACTIVITY_SAMPLE_INTERVAL_MS`   |        100 |
| `VOICE_ACTIVITY_HOLD_DURATION_MS`     |        300 |
| `VOICE_ACTIVITY_RMS_THRESHOLD`        |       0.02 |

## Provisioning

Use a Cloudflare account with access to Workers, SQLite Durable Objects, R2, Turnstile and Realtime. Keep local and production credentials and resources separate.

1. Choose the application hostname. Set the Worker name in `wrangler.jsonc` under `env.production`. Keep the `ROOMS` binding to `Room`, the SQLite migration and the `ASSETS` routing rules. The build produces the client assets and a generated Wrangler configuration.
2. Create a [Turnstile widget](https://developers.cloudflare.com/turnstile/get-started/widget-management/) for that hostname. Put the public `TURNSTILE_SITE_KEY` in `env.production.vars.APP_SETTINGS` and store the paired `TURNSTILE_SECRET_KEY` privately.
3. Create a [Realtime SFU application](https://developers.cloudflare.com/realtime/sfu/) and a [TURN key](https://developers.cloudflare.com/realtime/turn/). Save the pairs as `REALTIME_SFU_APP_ID`, `REALTIME_SFU_APP_SECRET`, `REALTIME_TURN_KEY_ID` and `REALTIME_TURN_KEY_SECRET`.
4. Create a private R2 bucket and set its name on the `MEDIA` binding in `env.production.r2_buckets`. The signer uses that same bucket name. Create [S3 credentials](https://developers.cloudflare.com/r2/api/tokens/) scoped to object read/write in that bucket. Save `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. Leave public access disabled.
5. Set [bucket CORS](https://developers.cloudflare.com/r2/buckets/cors/) with the exact deployed origin including scheme and any nonstandard port. Replace the example origin below. Configure the separate development bucket for the actual local origin. A browser PUT is unconditional. Do not add an If-Match or If-None-Match header.

```json
[
  {
    "AllowedOrigins": ["https://watch.example.org"],
    "AllowedMethods": ["GET", "PUT"],
    "AllowedHeaders": [
      "Content-Type",
      "Cache-Control",
      "Range",
      "Authorization"
    ]
  }
]
```

List `Authorization` explicitly. Without it, R2 can reject Safari’s preflight for the redirected `playlist.m3u8` request with HTTP 403. HLS.js may report this as `manifestLoadError` with code `0`.

6. Set an [object lifecycle rule](https://developers.cloudflare.com/r2/buckets/object-lifecycles/) to expire the `rooms/` prefix after **longer than the maximum room lifetime** (for example two days for the one-day default). Verify the deployed rule. A signed PUT can recreate an object after immediate deletion and the delayed sweep. The lifecycle rule covers late writes.
7. Generate a separate random `JWT_SECRET` with at least 256 bits of entropy for each environment. Changing it invalidates active credentials. Keep secrets out of logs, source control and client configuration.

For local development copy `.dev.vars.example` to ignored `.dev.vars` and fill in every listed key using development values. Set the local site key in `env.development.vars.APP_SETTINGS` and the development bucket on its `MEDIA` binding. `npm run dev` selects the development environment. Local Wrangler emulates Worker bindings including R2, while browser requests signed for R2 reach the configured remote bucket. Check remote storage after manual tests. Automated tests use provider fixtures.

## Deploying and updating

Sign in with `npx wrangler login` and confirm the account with `npx wrangler whoami`. Put the production values for every key in `.dev.vars.example` in your ignored `.env.production`. Then run:

- `npm run deploy:load-envs -- --first-deploy` to validate the file, build for production and upload the code and secrets together.
- `npm run deploy:load-envs` for an existing Worker when you want to upload every listed secret before deploying the build. [Each secret upload deploys a new Worker version immediately](https://developers.cloudflare.com/workers/configuration/secrets/#via-wrangler).
- `npm run deploy:production` for code updates that use the Worker Secrets already installed.

Review the target account, bindings, hostname, widget and bucket before deployment.

Run the local gates above, then `CLOUDFLARE_ENV=production npm run build`. Inspect the configuration referenced by `.wrangler/deploy/config.json` for the production name, variables and bindings. The plain `npm run deploy` targets development. The build command only builds. Verify direct public navigation and room admission on HTTPS. Test two browsers, microphone access, upload, playback, CORS and termination. Check SFU closure and bucket cleanup after outstanding writes.

For updates, review configuration, dependencies and migrations, run `npm ci`, repeat the gates, rebuild and redeploy. Preserve the Durable Object namespace and migration history. Before replacing an incompatible prototype, drain old rooms and outstanding media writes or use an approved migration per [ADR 0002](docs/adr/0002-m0-foundation-layout.md).

## Capacity and costs

Check account-specific quotas before deployment. Reference figures checked 2026-12-15 can change.

- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) include 100,000 requests per day on Free and a 25 MiB individual static asset limit. Keep FFmpeg compressed. Budget for requests and CPU, including authenticated media redirects.
- [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/limits/) allow up to 10 GB per SQLite object subject to account limits (5 GB total on Free). Requests, active duration, rows and storage can incur [charges](https://developers.cloudflare.com/durable-objects/platform/pricing/).
- [R2](https://developers.cloudflare.com/r2/pricing/) bills for storage and operations. Segments, playlist refreshes, retries and concurrent viewers increase operation counts. [Realtime](https://developers.cloudflare.com/realtime/pricing/) shares a monthly 1,000 GB egress allowance between SFU and TURN, then charges $0.05/GB. [Turnstile Free](https://developers.cloudflare.com/turnstile/plans/) allows 20 widgets per account.
- Room capacity includes disconnected participants during grace. There is no global room cap or application rate limiter. Incoming frames are bounded to 4 KiB by default, 16 KiB for chat, 64 KiB for voice and 512 KiB for upload authorization. Manifests allow up to 8,192 segments. Source metadata and completion checks cannot enforce a total stored-byte cap or prevent reuse of valid signed URLs. Monitor costs and usage.

See [release evidence](docs/planning/CONFORMANCE.md) for remaining acceptance work. Report issues with browser version, steps and sanitized symptoms. Omit invitations, media URLs, authentication headers and credentials.

Licensed under [MIT](LICENSE).

## Client error reports

Self-hosters should create one Cloudflare D1 database per environment with `npx wrangler d1 create <name>`. Replace the database names and IDs for the `CLIENT_ERRORS` bindings in `wrangler.jsonc`, including the default development binding. Apply migrations before starting locally or deploying.

```sh
npx wrangler d1 migrations apply CLIENT_ERRORS --env development --local
npx wrangler d1 migrations apply CLIENT_ERRORS --env development --remote
npx wrangler d1 migrations apply CLIENT_ERRORS --env production --remote
```

To investigate an error, use the correct database in the Cloudflare D1 console. Replace the sample UUID with the complete code from the participant.

```sql
SELECT datetime(received_at / 1000, 'unixepoch') AS received_utc,
       release, json_extract(payload, '$.operation') AS operation,
       json_extract(payload, '$.rawError') AS raw_error, payload
FROM client_errors
WHERE id = '00000000-0000-4000-8000-000000000000';
```

Delivery is best effort. The app can display a reference offline. The Worker accepts reports before admission, so treat them as unverified. The hourly Worker cron deletes rows aged 30 days or older. Monitor cron failures and D1 usage, including writes for indexes and deletions.
