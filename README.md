# Streamlocal

Streamlocal is an open-source browser watch party for local video. The foundation branch contains the routable public and room shells, shared contracts, and local verification for room storage and authentication. The room lifecycle milestone wires admission to that foundation. See [the implementation plan](docs/planning/TASKS.md).

## Local development

Install Node 24.24.0 using `.nvmrc`. The supported toolchain range is Node 22.19 through 22.x or Node 24 and later.

```sh
npm ci
npx playwright install chromium
npm run dev
```

Run the quality gates locally with `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, and `npm run format:check`. The aggregate test runs `test:unit`, `test:integration`, and `test:e2e`. Integration tests use disposable local Workers, Durable Objects, SQLite and R2. Browser tests start a loopback preview and create isolated contexts. Tests do not need provider credentials. The pre-commit hook enforces formatting on every branch and also runs lint, type checking and tests on `main`.

Use `npm run preview` to check the generated public HTML and room shell after a build. A preview build excludes `.dev.vars` files from its output. Requests at the secured HTTP boundaries require a configured Worker JWT secret.

## Configuration

Use `vars` in **the selected Wrangler environment** for non-secret settings. The Vite build exposes only the approved public projection, and the Worker rejects a mismatch before serving its API. Rebuild after changing public values. `APP_ENV` defaults to development, and `TURNSTILE_SITE_KEY` is optional until room admission is wired.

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

Use `.dev.vars.example` as the list of server-only settings for local development. Provision a randomly generated `JWT_SECRET` with at least 256 bits of entropy. Keep local secrets in the ignored `.dev.vars` file. Set deployment credentials using Worker Secrets and keep them separate from local credentials.

Production deployment is manual. Configure the named environment, private R2 and required Worker Secrets before using `npm run deploy:production`. The script selects the environment at build time and uses its generated Wrangler configuration. Before deploying over an existing prototype environment, verify the state of old rooms and outstanding media writes and follow the approved migration or drain procedure. See [ADR 0002](docs/adr/0002-m0-foundation-layout.md). Full provider, cost, and release setup documentation is a release milestone deliverable.

Licensed under [MIT](LICENSE).
