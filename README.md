# Streamlocal

Streamlocal is an open-source watch party for local video. Create a temporary room, share the invite link, and watch together in sync with voice and text chat. Only the host needs the video file. Their browser prepares it for streaming without re-encoding, so everyone sees the original picture and sound quality. No accounts or installs are required.

[Live demo](https://streamlocal.yusufahmed.site/)

[Get started](#getting-started) · [Capabilities](#capabilities) · [Architecture](#architecture) · [Terraform](#automated-infrastructure) · [Self-hosting](#self-hosting)

![Streamlocal watch party with two participants paused at the same timestamp, voice connected and chat open](docs/images/product-demo.png)

## Capabilities

- **Shared playback:** the host plays, pauses and seeks for the whole room. Everyone can also control their own playback and sync back to the host when needed.
- **No transcoding:** FFmpeg runs in the host's browser and stream-copies the selected video and audio tracks into HLS segments. Media is uploaded directly to private storage, preserving the original quality.
- **Chat and voice:** room-wide text chat keeps its full history for the life of the room, and audio-only voice chat shows who is speaking. Both are available even before a video is uploaded.
- **Temporary rooms:** rooms last up to 24 hours and delete their data automatically. If the host disconnects, the room holds their seat for two minutes before passing the host role to the longest-standing participant.
- **Access and privacy:** no accounts, profiles or libraries. Invite links only contain a random room ID, media is served through short-lived signed links, and Cloudflare Turnstile limits automated abuse.

> **Requirements and limits:** the host tab must stay in the foreground while uploading, and every participant's browser must support the selected video and audio codecs. Streamlocal rejects files it cannot stream-copy rather than transcoding them.

## Architecture

Streamlocal runs entirely on Cloudflare. A stateless Worker handles entry points, static assets, authentication and provider calls. Each room gets its own SQLite-backed Durable Object that owns membership, chat, playback state, upload progress and cleanup. The host's browser processes and uploads the video, and participants play it through HLS.js while voice runs over WebRTC through Cloudflare's Realtime SFU and TURN.

| Component                                  | Responsibility                                                                                                                |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Client (`src/`)                            | Browser app: public pages, room UI, chat, voice, FFmpeg processing, upload scheduling and playback                            |
| Shared contracts (`src/shared/`)           | Runtime-independent Zod schemas, configuration and media helpers used by both client and Worker                               |
| Worker (`worker/core/server/`)             | HTTP routing, Turnstile verification, admission JWTs, media authorization, usage totals and diagnostic reports                |
| Room Durable Object (`worker/core/rooms/`) | One per room: admission, membership, host succession, WebSockets, chat, playback history, upload lifecycle, alarms and SQLite |
| Provider adapters (`worker/services/`)     | R2 signing and storage, Cloudflare Realtime SFU, TURN and Turnstile integrations                                              |

### Services and stack

| Layer                | Technology                                                             |
| -------------------- | ---------------------------------------------------------------------- |
| Browser app          | React 19, TypeScript, Vite 7, Tailwind CSS 4, Zustand, React Router 7  |
| Video processing     | FFmpeg.wasm in a Web Worker, stream-copy HLS segmentation              |
| Playback             | HLS.js with Media Source Extensions                                    |
| Realtime             | Authenticated WebSockets, Cloudflare Durable Objects with SQLite       |
| Voice                | WebRTC via Cloudflare Realtime SFU and TURN                            |
| Storage              | Private Cloudflare R2 for media, D1 for totals, errors and bug reports |
| Security             | Cloudflare Turnstile, per-room admission JWTs, Zod boundary validation |
| Testing              | Vitest (unit and local Workerd integration), Playwright (Chromium E2E) |
| Infrastructure       | Terraform, Cloudflare provider, private R2 state                       |
| Build and deployment | Vite prerendering, Wrangler, Cloudflare Workers                        |

### How a room works

1. The host creates a room from the landing page. A random room ID and admission token are issued, and the room's Durable Object starts its 24-hour lifetime.
2. The host selects a local video. FFmpeg.wasm validates it, copies the chosen streams into HLS segments and keeps them in memory. The browser then uploads segments directly to R2 using short-lived signed URLs while reporting progress to the room.
3. As soon as the first 60 seconds (or the whole file, if shorter) are available, playback starts for everyone. HLS playlists are served through the Worker, which checks membership and redirects to a short-lived signed R2 URL.
4. Chat, playback commands, participant positions, upload progress and voice signaling all travel over one authenticated WebSocket per participant. Voice media flows through the SFU and TURN, never through the application Worker.
5. When a room is terminated or expires, its Durable Object closes connections, deletes R2 media and clears its SQLite storage. Cleanup is retried through persisted alarms if anything fails.

No global database, room registry, queue or application server is involved. Each room is isolated in its own Durable Object, so one room's failures or load do not affect another's.

## Getting started

### Requirements

- Node.js 24.24.0 (see `.nvmrc`); the supported range is Node 22.19–22.x or 24 and later
- A Cloudflare account with Workers, SQLite Durable Objects, R2, Turnstile and Realtime access for interactive rooms
- No provider credentials are needed to run the automated test suite

### Local development

From the repository root:

```bash
npm ci
npx playwright install chromium
cp -n .dev.vars.example .dev.vars
```

Follow the [development Terraform setup](infrastructure/README.md#local-development) for `npm run infra:apply:dev`, the remaining development credentials and D1 migrations. Alternatively, provision manually and fill in `.dev.vars` and the development bindings in `wrangler.jsonc`. Then run `npm run dev`. Local Wrangler emulates Worker bindings including R2, while browser requests signed for R2 reach the configured remote bucket. Check remote storage after manual tests.

Open the app at [http://localhost:5173](http://localhost:5173). Automated tests use provider fixtures and do not need credentials.

### Local service URLs

| Service                | Address                             |
| ---------------------- | ----------------------------------- |
| Web app and Worker API | `http://localhost:5173`             |
| Public pages           | `/`, `/about`, `/privacy`, `/terms` |
| Room page              | `/room/:roomId`                     |

### Quality gates

Run the same checks the pre-commit hooks enforce:

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run format:check
```

`npm test` runs the unit, local Workerd integration and Playwright browser suites. Integration tests use real local Workers, Durable Objects, SQLite and R2; browser tests create isolated contexts per participant.

## Automated infrastructure

Run these commands from the repository root. Terraform provisions Cloudflare resources. The [Node.js helper](infrastructure/terraform.mjs) selects the environment, initializes remote state and synchronizes local configuration. Wrangler handles D1 migrations, Worker secrets and deployments separately.

| Environment | Preview                   | Provision and sync         | Sync existing state only  |
| ----------- | ------------------------- | -------------------------- | ------------------------- |
| Development | `npm run infra:plan:dev`  | `npm run infra:apply:dev`  | `npm run infra:sync:dev`  |
| Production  | `npm run infra:plan:prod` | `npm run infra:apply:prod` | `npm run infra:sync:prod` |

### First setup on a Cloudflare account

1. Install Terraform 1.10 or later in the 1.x series and run `npm ci`. Create a private R2 bucket named `streamlocal-terraform-state` outside the Terraform stack. Keep this bucket when rebuilding the application.
2. Put a Cloudflare user API token in the ignored `.env.terraform` file as `CLOUDFLARE_API_TOKEN`. Grant edit access for R2, D1, Turnstile and Realtime. Restrict the file to your user with `chmod 600 .env.terraform`. Wrangler authenticates separately with `npx wrangler login`.
3. Copy [backend.hcl.example](infrastructure/backend.hcl.example) and [terraform.tfvars.example](infrastructure/terraform.tfvars.example) into the same directory without the `.example` suffix. Use the same account ID in both files. Set `hostname` to the production hostname without a scheme or path. This configures Turnstile and R2 CORS. It does not attach a custom domain.
4. Choose whether to reuse credentials or [provision new media and voice credentials](infrastructure/README.md#credential-options). Review existing resources before the first apply. Terraform cannot automatically adopt every resource already in the account.

Development and production use separate locked state files in the same bucket. The helper derives backend credentials in memory. Keep state, plans and secrets private. Review each plan for unexpected replacements or deletions. Recreating a database or bucket does not restore its contents.

### What gets synchronized

The helper writes development credentials to `.dev.vars` and production credentials to `.env.production`. The [environment template](.dev.vars.example) lists the nine Worker settings.

| Settings                                                                                             | Behavior after apply or sync                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `JWT_SECRET`                                                                                         | Generate a random 256-bit secret if missing or blank. Preserve an existing value. Restore the original from secure storage on a new checkout to avoid invalidating active sessions. |
| `TURNSTILE_SECRET_KEY`, `R2_ACCOUNT_ID`                                                              | Read from the selected Terraform state.                                                                                                                                             |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`                                                           | Preserve existing bucket-scoped credentials by default. Sync new keys when Terraform manages the media token.                                                                       |
| `REALTIME_SFU_APP_ID`, `REALTIME_SFU_APP_SECRET`, `REALTIME_TURN_KEY_ID`, `REALTIME_TURN_KEY_SECRET` | Sync managed credentials. Development reuses its existing pair by default.                                                                                                          |
| Public Wrangler bindings                                                                             | Update the selected D1 database ID and Turnstile site key in `wrangler.jsonc`. Development also updates the default D1 ID.                                                          |

If external keys are missing, add them to the selected environment file and rerun its sync command. Review and commit public binding changes. Never commit the secret files. Sync reads saved state and does not deploy the Worker.

### Shipping a feature that needs infrastructure

1. Define the resource in `infrastructure/`. Add Wrangler bindings and extend the helper only when the feature needs new configuration or credentials.
2. Run `npm run infra:plan:dev`, review the plan and run `npm run infra:apply:dev`. Apply any [development migrations](infrastructure/README.md#local-development) to the local and remote development databases. Run `npm run dev` and verify the feature before merging.
3. From the reviewed release, run `npm run infra:plan:prod` and `npm run infra:apply:prod`. Review the production bindings. If the D1 schema changed, run `npx wrangler d1 migrations apply CLIENT_ERRORS --env production --remote` before deploying code that requires it.
4. Choose the [deployment command](#3-deploy) for a first release, secret update or code-only change. For code-only releases, skip Terraform. Production deployment remains manual.

## Self-hosting

Streamlocal deploys as a single Worker with Cloudflare-managed services. For production storage, Turnstile and Realtime provisioning, see the [Terraform setup](infrastructure/README.md) before creating resources manually. Keep local and production credentials and resources separate.

### 1. Configure the Worker

Choose the application hostname and set the Worker name in `wrangler.jsonc` under `env.production`. Keep the `ROOMS` Durable Object binding, the SQLite migration and the `ASSETS` routing rules intact. The build produces the client assets and a generated Wrangler configuration.

### 2. Provision the Cloudflare resources

Use [automated infrastructure](#automated-infrastructure) or follow the manual steps below. If you used Terraform, skip resource creation, confirm the matching media bucket, supply any external credentials and apply the D1 migrations in step 7.

1. **Turnstile:** create a widget for the public hostname. Put the public `TURNSTILE_SITE_KEY` in `env.production.vars.APP_SETTINGS` and store the paired `TURNSTILE_SECRET_KEY` privately.
2. **Realtime:** create a Realtime SFU application and a TURN key. Save `REALTIME_SFU_APP_ID`, `REALTIME_SFU_APP_SECRET`, `REALTIME_TURN_KEY_ID` and `REALTIME_TURN_KEY_SECRET` as Worker secrets.
3. **R2 media:** create a private bucket and set its name on the `MEDIA` binding in `env.production.r2_buckets`. Create S3 credentials scoped to object read/write in that bucket, and save `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. Leave public access disabled.
4. **R2 CORS:** allow the exact deployed origin (including scheme and any nonstandard port), methods `GET` and `PUT`, and the headers below. The browser PUT is unconditional, so do not add `If-Match` or `If-None-Match`.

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

   List `Authorization` explicitly. Without it, R2 can reject Safari's preflight for the redirected `playlist.m3u8` request with HTTP 403 (reported by HLS.js as `manifestLoadError` with code `0`).

5. **R2 lifecycle rule:** expire the `rooms/` prefix after **longer than the maximum room lifetime** (for example two days for the one-day default). A signed PUT can recreate an object after immediate deletion and the delayed sweep; the lifecycle rule covers late writes. Verify the deployed rule.
6. **JWT secret:** for manual setup, generate a separate random `JWT_SECRET` with at least 256 bits of entropy for each environment. Changing it invalidates active credentials. Keep secrets out of logs, source control and client configuration.
7. **Diagnostics database:** create one D1 database per environment with `npx wrangler d1 create <name>` and set the `CLIENT_ERRORS` bindings in `wrangler.jsonc`, including the default development binding. Apply migrations before starting or deploying:

   ```bash
   npx wrangler d1 migrations apply CLIENT_ERRORS --env development --local
   npx wrangler d1 migrations apply CLIENT_ERRORS --env development --remote
   npx wrangler d1 migrations apply CLIENT_ERRORS --env production --remote
   ```

### 3. Deploy

Sign in with `npx wrangler login` and confirm the account with `npx wrangler whoami`. For first deployments and secret updates, confirm that your ignored `.env.production` contains every value listed in `.dev.vars.example`. Choose one command.

- `npm run deploy:load-envs -- --first-deploy` — validate the environment file, build for production and upload code and secrets together.
- `npm run deploy:load-envs` — upload every listed secret before deploying the build. Each secret upload deploys a new Worker version immediately.
- `npm run deploy:production` — code-only updates using the Worker Secrets already installed.

Review the target account, bindings, hostname, widget and bucket before deploying. For updates, review configuration, dependencies and migrations, run `npm ci`, repeat the quality gates, rebuild and redeploy. Preserve the Durable Object namespace and migration history.

### Configuration

Top-level `vars.APP_SETTINGS` in `wrangler.jsonc` hold the defaults. Override any key inside `env.development.vars.APP_SETTINGS` or `env.production.vars.APP_SETTINGS`, then rebuild and redeploy. The browser receives the public settings it needs, and the Worker and Room Durable Object validate the same values.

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

### Capacity and costs

Check account-specific quotas before deploying; figures checked 2026-12-15 can change.

- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) include 100,000 requests per day on Free and a 25 MiB individual static asset limit. Keep FFmpeg compressed and budget for requests and CPU.
- [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/limits/) allow up to 10 GB per SQLite object subject to account limits (5 GB total on Free). Requests, active duration, rows and storage can incur [charges](https://developers.cloudflare.com/durable-objects/platform/pricing/).
- [R2](https://developers.cloudflare.com/r2/pricing/) bills for storage and operations. Segments, playlist refreshes, retries and concurrent viewers increase operation counts.
- [Realtime](https://developers.cloudflare.com/realtime/pricing/) shares a monthly 1,000 GB egress allowance between SFU and TURN, then charges $0.05/GB.
- [Turnstile Free](https://developers.cloudflare.com/turnstile/plans/) allows 20 widgets per account.

Room capacity includes disconnected participants during their grace period. There is no global room cap or application rate limiter. Incoming frames are bounded to 4 KiB by default, 16 KiB for chat, 64 KiB for voice and 512 KiB for upload authorization. Manifests allow up to 8,192 segments. Source metadata and completion checks cannot enforce a total stored-byte cap or prevent reuse of valid signed URLs — monitor costs and usage.

### Client error reports

Client errors are stored in D1 as sanitized JSON. Delivery is best effort, and the app can display a reference offline. The Worker accepts reports before admission, so treat them as unverified. An hourly cron deletes rows aged 30 days or older; monitor cron failures and D1 usage, including writes for indexes and deletions.

To investigate a report, open the correct D1 database in the Cloudflare dashboard and replace the sample UUID with the complete code from the participant:

```sql
SELECT received_at, room_id, country,
       release, json_extract(payload, '$.operation') AS operation,
       json_extract(payload, '$.rawError') AS raw_error, payload
FROM client_errors
WHERE id = '00000000-0000-4000-8000-000000000000';
```

### Bug reports and public usage

Apply migration 0002 immediately before deploying the matching Worker in each environment. It preserves existing error IDs and converts millisecond timestamps to UTC text. Older Workers cannot write the new timestamp format during the cutover. The migration contains several DDL and copy statements that D1 does not apply as one guaranteed transaction, so stop writes and take an export first if existing reports matter. If the cutover is interrupted, inspect whether `client_errors` and `client_errors_utc` remain before retrying; do not assume a partial run rolled back. Verify a local upgrade first. Check that reports still resolve by ID and that the hourly trigger deletes both report types after 30 days.

Treat voluntary descriptions as private, untrusted text. Neither a room ID nor an error reference proves membership. Country is approximate and can be missing. Query reports only in the appropriate operator database.

```sql
SELECT id, received_at, description, error_id, room_id, country, browser, platform, release
FROM bug_reports
WHERE id = '00000000-0000-4000-8000-000000000000';

SELECT * FROM daily_metrics ORDER BY day DESC LIMIT 30;

SELECT COALESCE(SUM(rooms_created), 0) AS rooms_created,
       COALESCE(SUM(videos_played), 0) AS videos_played,
       COALESCE(SUM(users_joined), 0) AS users_joined
FROM daily_metrics;
```

The landing page shows best-effort totals since rollout, cached for five minutes. Each successful new admission counts once, including the host. Reconnects are excluded. Each video counts once when room playback starts, regardless of viewer count. Daily UTC totals have no expiry. Monitor Worker warnings for missed increments during D1 outages.

### Manual acceptance checklist

After deploying, verify direct public navigation and room admission on HTTPS. Test with two browsers: microphone access, upload, playback, CORS and room termination. Check SFU closure and bucket cleanup after outstanding writes.

## Commands

See [automated infrastructure](#automated-infrastructure) for the environment-specific plan, apply and sync commands.

| Command                                      | Description                                            |
| -------------------------------------------- | ------------------------------------------------------ |
| `npm run dev`                                | Start local development                                |
| `npm run build`                              | Build the client, Worker and prerendered pages         |
| `npm run preview`                            | Preview the built public pages and room shell          |
| `npm run typecheck`                          | TypeScript validation                                  |
| `npm run lint`                               | ESLint validation                                      |
| `npm run format`                             | Apply Prettier formatting                              |
| `npm run format:check`                       | Check formatting                                       |
| `npm test`                                   | Run unit, integration and end-to-end tests             |
| `npm run test:unit`                          | Run Vitest unit tests                                  |
| `npm run test:integration`                   | Run local Workerd integration tests                    |
| `npm run test:e2e`                           | Run Playwright browser tests                           |
| `npm run deploy`                             | Build and deploy to the development environment        |
| `npm run deploy:load-envs -- --first-deploy` | Deploy code and secrets to a new production Worker     |
| `npm run deploy:load-envs`                   | Update production secrets and deploy code              |
| `npm run deploy:production`                  | Build and deploy to production using installed secrets |

## Documentation

- [Product concept](docs/product/CONCEPT.md), [requirements](docs/product/PRD.md), [domain model](docs/product/DOMAIN.md) and [UX](docs/product/UX.md)
- [Architecture](docs/engineering/ARCHITECTURE.md), [data](docs/engineering/DATA.md), [contracts](docs/engineering/CONTRACTS.md), [security](docs/engineering/SECURITY.md), [infrastructure](docs/engineering/INFRASTRUCTURE.md) and [testing](docs/engineering/TESTING.md)
- [Video specification](docs/specs/VIDEO.md) and [voice specification](docs/specs/VOICE.md)
- [Conformance matrix and release evidence](docs/planning/CONFORMANCE.md)

Licensed under [MIT](LICENSE). Report issues with browser version, steps and sanitized symptoms. Omit invitations, media URLs, authentication headers and credentials.
