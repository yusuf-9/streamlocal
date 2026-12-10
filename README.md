# Streamlocal app

Single deployable Cloudflare Worker with a Vite/React client. The Worker owns HTTP routing and the SQLite-backed room coordinator; browser code imports only shared protocol types. The client in this phase is an app shell, with product flows added in later phases.

## Server conventions

The server follows the class based structure in `reference/`: `Config` groups and validates Worker settings, `WorkerServer` owns request routing and error handling, and `RoomService` and the Cloudflare adapters encapsulate platform integrations. Dependencies are passed through constructors so tests can supply deterministic fakes. Configuration comes from the Cloudflare `env` object, with secrets stored as Worker secrets; the server does not read `process.env`.

## Starter template choice

Cloudflare does not publish one starter with this entire product stack pre-wired. The closest base is its [React + Vite + Workers starter](https://github.com/cloudflare/templates/tree/main/react-starter-template), which provides the requested SPA, Worker API, Workers Assets, and Vite development loop. The official [Durable Chat template](https://github.com/cloudflare/templates/tree/main/durable-chat-template) is a useful reference for per-room SQLite and WebSocket patterns, but uses PartyKit and does not set up private R2, Realtime SFU/TURN, or Turnstile. This project keeps the React starter shape and adds the services Streamlocal needs directly.

## Local development

1. Install Node.js 20+ and npm, then run `npm install` from this directory.
2. Run `npm run dev`. The Vite Cloudflare plugin runs the Worker and local bindings.
3. Optional service credentials belong in `.dev.vars` (copy `.dev.vars.example`). Never put secrets in `vars`, source code, or client configuration.
4. Run `npm run build`, `npm run lint`, `npm run typecheck`, `npm test`, and `npm run format:check` before pushing.

Wrangler provisions local SQLite-backed Durable Objects and local R2 emulation by default. No Cloudflare account is needed for local work. To test deployed services, create the named development R2 bucket and deploy with `npm run deploy`. Add integration secrets with `wrangler secret put <NAME> --env development`; production has its own bindings and secrets. The R2 bucket must remain private and be configured with CORS for the deployed application origin and local development origin when browser uploads are introduced.

## Cloudflare services

- Workers serves static assets and API routes.
- SQLite Durable Objects own room state and hibernating WebSockets.
- A private R2 bucket is bound for later media storage.
- Realtime SFU, TURN, and Turnstile are typed server-side service boundaries; put credentials in Worker secrets. Phase 0 deliberately does not call these services.
- Rate limits and expiry cleanup are added with the room APIs that need them.

## Environments

`development` and `production` use distinct Worker names and R2 buckets. Create both buckets before deploying. Durable Object SQLite migrations are versioned in Wrangler configuration. Production deployment is explicit via `npm run deploy:production`.

For a local room plumbing smoke check, start the dev server, `POST /api/_dev/rooms/<uuid>`, then connect to `/api/rooms/<uuid>/socket` as a WebSocket. The room creation helper is development-only; user-facing room creation arrives in phase 1.
