# Streamlocal Implementation Plan

Implement one reviewed phase at a time. Each phase is a user-facing feature or the foundation it needs, delivered end to end across the client and Cloudflare Worker where applicable. Follow `coding-guidelines.md`: use test-driven development (failing test first, then implementation, then refactor).

Use `test-apps/cloudflare-starter` as the reference for media processing, upload, and private R2 access. Use `test-apps/voice-conference-prototype` as the reference for SFU signaling, event patterns, and audio conferencing. Do not use `test-apps/streamlocal-app`.

## Phase 0 — App scaffolding and Cloudflare foundation

**Goal:** Establish a working, deployable application and the service boundaries required by later features. Do not implement the product flows yet.

**Work**

- Create the new client and Worker project structure described by `implementation-spec.md`, with strict TypeScript, shared contracts, Vite/React, Wrangler, and local development configuration.
- Configure Prettier, ESLint, Husky, lint-staged, and the `lint`, `typecheck`, `format`, and `format:check` scripts. On each commit, run lint-staged, full lint, and TypeScript build/typecheck.
- Set up the Cloudflare Worker entry point, static asset serving, explicit API routing, validated configuration, common error handling, and health endpoint so the deployed app serves a working shell.
- Add the SQLite Durable Object binding, class, migration/schema, and storage interface/repository class for reading and writing room-scoped data. Add the WebSocket accept/upgrade and lifecycle skeleton with a versioned protocol boundary; feature-specific events arrive in later phases.
- Define interfaces and adapter boundaries for Cloudflare Realtime SFU and TURN credential services. Keep secrets in Worker configuration. Add a private R2 binding and storage/signing interface boundary for the later video phase.
- Configure environment-specific bindings and document local setup, secrets, and deployment prerequisites. Use development resources distinct from production resources.
- Add test infrastructure, deterministic fakes, and boundary/DI lint rules.

**Exit criteria**

- The client and Worker run locally and the app shell deploys successfully to a development Cloudflare environment.
- Health/static routes work; Durable Object storage and WebSocket plumbing can be exercised with a focused test or local smoke check.
- SFU, TURN, and R2 are represented by typed interfaces/adapters with validated configuration boundaries; secrets are not exposed to the client.
- Formatting, lint, TypeScript build/typecheck, tests, and commit hook are configured and pass.

## Phase 1 — Room creation, invitation, and joining

**Goal:** A host can create a room and share its link; a viewer can join through that link and reach the room page.

**Work**

- Build the landing page and create-room form, including display name and Turnstile flow.
- Implement Worker room-create, room-status, join, session, and leave routes, with Durable Object persistence, room ID generation, expiry, capacity, participant identity, host role, and signed participant JWT behavior.
- Build the join form and distinct room page shell. Handle expired/full links and useful next actions.
- After room creation, show a copyable invite URL. Opening an invite link should resolve room status, collect a name when needed, join, and navigate into the room. Refresh/reconnect should restore the same participant session when valid.
- Add room snapshot and participant roster plumbing over the shared room state/WebSocket protocol. Keep in-room media, audio, and chat controls out of this phase.

**Exit criteria**

- Tests cover room creation, host membership, invite URL, join, duplicate display names, full/expired room, session restore, explicit leave, and invalid requests.
- Browser flow verifies create → copy link → open as viewer → join → room page, plus refresh/reconnect.
- Room state is authoritative in the Durable Object; client role/state is derived from its response/events.

## Phase 2 — Audio conferencing

**Goal:** Room participants can talk through Cloudflare Realtime SFU, with listener mode and local controls.

**Work**

- Study and reuse the signaling/event patterns from `test-apps/voice-conference-prototype`; adapt them to room authorization and the Worker/SFU interfaces from Phase 0.
- Implement Worker/DO signaling and participant publication state, SFU session lifecycle, TURN credential issuance/refresh, reconnect, and failure recovery.
- Add the client join audio flow, mic permission request, default unmuted behavior when available, listener mode when denied, mute/unmute, speaking/muted indicators, and per-remote-participant local volume.
- Use an SFU topology appropriate for 12 participants; validate current session/track limits and serialize mutations as required. Record any architecture choice in an ADR.

**Exit criteria**

- Tests cover authorization, signaling message validation/order, mute state, listener mode, and reconnect/recovery behavior.
- Real service/browser verification covers late join, mic publish/subscribe, mute/unmute, individual remote volume, listener mode, reconnect, and 12 participants.
- Audio setup failure still lets a participant enter the room as a listener.

## Phase 3 — Text chat

**Goal:** Participants can exchange text messages and read room history, including after joining late.

**Work**

- Add chat persistence to Durable Object SQLite storage and validated, authorized WebSocket send/broadcast events.
- Implement bounded history storage, cursor pagination, stable message IDs/timestamps, text/name normalization, and configurable message length/rate limits.
- Build the chat panel, message list, composer, pending/error handling, and history/live-message reconciliation without gaps or duplicates.

**Exit criteria**

- Tests cover validation, authorization, ordering, pagination, rate/length limits, persistence, and duplicate-free history/live merge.
- Browser verification covers live messages, late join history, reconnect, and safe rendering as text.
- Chat retention and room expiry behavior match the spec.

## Phase 4 — Video processing, upload, and shared playback

**Goal:** The host can select a local video, process it in the browser, upload progressively to private R2, and watch it with the room.

**Work**

- Use `test-apps/cloudflare-starter` as the reference for FFmpeg WebAssembly, track selection, HLS output, subtitles, R2 signing, and authorized media redirects. Reuse proven ideas while implementing the product in the new app.
- Load/download FFmpeg in the browser on demand when the host starts a new file upload, rather than on initial app load. Check the 2 GiB file limit before probing/processing.
- Implement track probing/selection, stream-copy segmentation, optional supported text subtitle extraction, and compatibility/error messaging.
- Prove and implement bounded-memory progressive processing: expose completed segments to the uploader while processing continues; track memory, segment timing, manifest updates, cancellation, retry, and resume. Do not retain the entire input plus all generated segments in memory.
- Add host-only Worker routes for video creation, bounded signed PUT URL batches, upload progress/manifest updates, completion, replacement, and resume. Persist authoritative upload state in the Durable Object and media objects in private R2.
- Build clear upload status text for each operation, including segmentation progress and percentage, current upload file/segment out of total when known, uploaded-through time, speed, retries, and failures. Clearly communicate that processing/upload is ongoing.
- Implement stable same-origin live/final playlists and authorized Worker media routes that redirect to short-lived signed R2 GET URLs. Never put signed R2 URLs into playlists.
- Add HLS playback, host-only shared play/pause/seek, viewer-local volume/subtitle visibility, drift correction/resync, viewer-local buffering, and upload-buffer wait/resume behavior.

**Exit criteria**

- Tests cover early size rejection, track selection/unsupported media, progressive segment order and playlist generation, upload retry/resume/cancel, authorization, signed URL behavior, and playback permissions/state.
- A real-browser spike records peak memory and proves playback can begin after the configured startup buffer while processing/upload continues.
- Deployed private R2 verification confirms public access is disabled, authorized media works through stable same-origin URLs, and unauthorized access fails.
- End-to-end verification covers subtitles, progressive playback, upload failure/retry, host replacement, viewer buffering isolation, and shared playback controls.

## Phase 5 — Spec and code audit; release readiness

**Goal:** Verify the completed feature set against `implementation-spec.md` and `concept.md`, close gaps, and document evidence and remaining limitations.

**Work**

- Audit every decided product rule, hard limit, HTTP/WebSocket route, privacy/abuse control, required error state, and release criterion in the spec against implementation and tests.
- Review architecture, dependency boundaries, configuration/secrets, logs, Durable Object persistence/deadlines, R2 authorization/cleanup, voice limits, and failure/reconnect behavior.
- Run the complete automated suite and the deployed browser/service checklist across supported browsers and at least two networks.
- Fix each discovered gap test-first. Update API docs, ADRs, operational/deployment notes, supported-browser matrix, and known limitations.

**Exit criteria**

- Every spec requirement is marked implemented and verified, or listed with an explicit open decision/known limitation and owner follow-up.
- Lint, TypeScript build/typecheck, formatting check, automated tests, and commit checks pass.
- Release evidence covers 12-person voice, 2 GiB boundary, progressive bounded-memory playback, private R2, expiry/cleanup, reconnect/succession, chat, and the full create/join flow.
