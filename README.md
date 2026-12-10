# Streamlocal app

Single deployable Cloudflare Worker with a Vite/React client. The Worker owns HTTP routing and the SQLite-backed room coordinator; browser and Worker share versioned room protocol types. Room creation, invite links, joining, participant sessions, roster, voice conferencing, and Phase 3 text chat are implemented. Video is a later phase.

## Conventions

The app follows the class-based structure in `reference/` while keeping a single deployable unit.

- Shared transport contracts live in `src/shared/` (`rest/` for HTTP, `ws/` for the versioned socket protocol). Types are inferred from Zod schemas, and both client and Worker validate against them.
- The Worker is composed in `worker/index.ts`: `Config` validates bindings, `SessionService` signs and verifies participant JWTs with `jose`, `RoomService` is the Durable Object gateway, and `Server` composes small routers under `worker/core/server/routers/`. The `Room` Durable Object (`worker/core/rooms/`) owns state through a `RoomRepository`.
- The client is organized as `src/app/` (composition, routing, providers), `src/common/` (HTTP adapter, API client, shared components, models, utils), and `src/modules/` (feature modules with their own components, hooks, store, services, and contexts).
- Dependencies are passed through constructors or React context composition roots so tests can supply deterministic fakes. Configuration comes from the Cloudflare `env` object, with secrets stored as Worker secrets; the server does not read `process.env`.

## Starter template choice

Cloudflare does not publish one starter with this entire product stack pre-wired. The closest base is its [React + Vite + Workers starter](https://github.com/cloudflare/templates/tree/main/react-starter-template), which provides the requested SPA, Worker API, Workers Assets, and Vite development loop. The official [Durable Chat template](https://github.com/cloudflare/templates/tree/main/durable-chat-template) is a useful reference for per-room SQLite and WebSocket patterns, but uses PartyKit and does not set up private R2, Realtime SFU/TURN, or Turnstile. This project keeps the React starter shape and adds the services Streamlocal needs directly.

## Local development

1. Install Node.js 20+ and npm, then run `npm install` from this directory.
2. Run `npm run dev`. The Vite Cloudflare plugin runs the Worker and local bindings.
3. Copy `.dev.vars.example` to `.dev.vars` and fill in the required local values. `worker/core/config` is the runtime environment contract: required settings have no code defaults, and startup fails when they are missing or invalid. The example file documents that contract; Wrangler config only declares Cloudflare bindings and resources. Chat defaults to 2,000 Unicode characters and 5 messages per 10 seconds per participant; configure `CHAT_MAX_LENGTH`, `CHAT_RATE_LIMIT_COUNT`, and `CHAT_RATE_LIMIT_WINDOW_SECONDS` to change these limits.
4. Run `npm run build`, `npm run lint`, `npm run typecheck`, `npm test`, and `npm run format:check` before pushing.

Wrangler provisions local SQLite-backed Durable Objects and local R2 emulation by default. The Worker and room settings run locally; both room creation and joining require a configured Turnstile widget and call Cloudflare's verification endpoint. Set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` in `.dev.vars` for local use. If the site key is missing, the client displays a configuration error; if server verification credentials are missing, room creation and joining fail closed with a configuration error. To deploy, configure `APP_ENV`, `MAX_PARTICIPANTS`, `MAX_UPLOAD_BYTES`, `ROOM_TTL_SECONDS`, and `RECONNECT_GRACE_SECONDS` as Worker variables for each environment, plus `TURNSTILE_SITE_KEY` as a variable and `JWT_SECRET` and `TURNSTILE_SECRET_KEY` as secrets. `TURNSTILE_SITE_KEY` must match the Turnstile widget allowed origins. Missing required app settings or `JWT_SECRET` stop Worker startup. Then create the named environment R2 bucket and deploy with `npm run deploy:production` (or `npm run deploy` for development). Add the Phase 2 integration secrets only when enabling those integrations. Keep R2 private; configure CORS for deployed and local origins when browser uploads are introduced.

## Cloudflare services

- Workers serves static assets and API routes.
- SQLite Durable Objects own room state and hibernating WebSockets.
- A private R2 bucket is bound for later media storage.
- Realtime SFU and TURN are typed server-side service boundaries for Phase 2. Room creation verifies Turnstile server-side; only its site key is public. Local development uses the same Turnstile challenge and verification flow as production.
- Room expiry and reconnect reservations are enforced by the Durable Object. Edge rate limits and media cleanup remain later work.

## Environments

`development` and `production` use distinct Worker names and R2 buckets. Create both buckets before deploying. Durable Object SQLite migrations are versioned in Wrangler configuration. Production deployment is explicit via `npm run deploy:production`.

For local development, start the app and create a room from the landing page. On `localhost` and `127.0.0.1`, the Worker accepts a local-only Turnstile token so the room flow works without Cloudflare credentials. Production always verifies the real challenge server-side.
