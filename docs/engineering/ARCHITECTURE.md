# System Architecture

Status: Confirmed — decisions 77–85

## 1. System topology (77)

- React + TypeScript browser application built with Vite. Public pages are prerendered at build time using React renderToString and served through Workers Static Assets; interactive landing content hydrates. Room pages are client-rendered.
- A stateless Cloudflare Worker serves HTTP entry points and static assets.
- One SQLite-backed Durable Object (DO) per room owns authoritative room state and WebSocket connections.
- Private R2 bucket stores HLS media. Cloudflare SFU and TURN provide voice connectivity. Turnstile protects admission.
- No global room registry, global database, concurrent-room limit, separate application server, queue or cache service. Per-room participant limits remain.

## 2. Repository (78)

Single repository, package and Worker deployment. Preserve the existing feature and module organization under `src/app/`, `src/common/`, `src/modules/` and `worker/`. Keep runtime-independent contracts and utilities in `src/shared/` as established in [ADR 0002](../adr/0002-m0-foundation-layout.md). Place build/prerender scripts into `scripts`; integration and end-to-end tests into `tests`; specifications into `specs`; static assets into `public`. Root configuration includes package.json, vite.config.ts, wrangler.jsonc and tsconfig.json. Unit tests are colocated. Shared types and validation schemas are runtime-independent. Client code cannot import server code; credentials and bindings remain server-only. Frontend and API share an origin.

## 3. Server responsibilities (79)

Worker: HTTP routing, Turnstile verification, JWT issuance and verification, room and participant ID generation, delegation to room DOs.

Room DO: admission, membership, host ownership, WebSockets, domain rules, SQLite persistence, expiry and cleanup orchestration, media authorization. DOs do not communicate with one another. Business rules are not duplicated in the Worker.

Shared server integration modules encapsulate R2, SFU and TURN APIs and may be called by Worker or DO.

## 4. Client responsibilities (80)

Feature modules: Room, Realtime, Chat, Participants, Video Upload, Video Playback, Voice and Theme. Each owns its components, hooks, services and feature state. React handles rendering; Zustand holds shared client state; local hooks hold component-local state. WebSocket and WebRTC services are framework-independent TypeScript. FFmpeg WASM runs in a Web Worker. Modules communicate through defined interfaces and shared state; isolate feature failures.

## 5. Communication boundaries (81)

- HTTP: room creation and admission, read-only membership revalidation, static assets, media upload and retrieval.
- One authenticated WebSocket per running application instance per room: snapshots, lifecycle, chat and acknowledgements, membership, host changes, playback commands and positions, upload authorization/progress/lifecycle, SFU session and track management, SDP negotiation and renegotiation, TURN credential retrieval and voice state.
- DO handles SFU/TURN signaling requests and invokes Cloudflare service APIs through server integration modules.
- Voice media uses WebRTC through SFU/TURN; no participant-to-participant media connections.
- No media bytes over application WebSocket; no polling of authoritative room state. HLS playlist reloads are media retrieval, not room-state polling. Refresh revalidation is a single read-only membership check, not polling, and does not reconcile lifecycle state, mutate participants or schedule alarms.

## 6. State ownership (82)

| State                                      | Owner/storage                                   |
| ------------------------------------------ | ----------------------------------------------- |
| Room metadata, lifecycle, membership, host | DO SQLite                                       |
| Chat history                               | DO SQLite                                       |
| Video metadata and upload progress         | DO SQLite                                       |
| Authoritative room playback                | DO SQLite                                       |
| Voice session and published track metadata | DO SQLite                                       |
| Individual playback positions              | Transient server state                          |
| Speaking indicators                        | Transient client state                          |
| WebSocket connections                      | DO WebSocket Hibernation API                    |
| HLS playlists and media                    | R2                                              |
| Room admission JWT                         | Client sessionStorage per tab (memory fallback) |
| Other local session/UI state               | Client memory                                   |
| Theme preference                           | localStorage                                    |

Correctness cannot depend on DO memory surviving hibernation or eviction. Transient positions can be reconstructed from subsequent updates. Zustand is a client representation, not the authority. A stored admission only supplies a credential for the DO to revalidate; DO membership and grace rules remain authoritative. Each client detects speaking from local and subscribed remote audio via Web Audio API; no server-side speaking events, processing or storage. Mic mute status is server-managed and broadcast. Persistent room data is removed upon termination. No Redis, KV, D1 or external database.

## 7. Media transfer (83)

Host requests upload authorization over WebSocket. Room DO validates host ownership and active upload; server issues presigned PUT URLs scoped to authorized objects. Browser uploads directly to R2 and reports progress over WebSocket. FFmpeg segmentation and stream-copy processing are client-side.

HLS playlists contain absolute stable application-origin media URLs. Every playlist or media retrieval begins at the Worker, which validates authorization through the Room DO and responds with HTTP 307 to a short-lived presigned R2 GET URL. R2 serves response bodies directly. Live playlist redirects and responses must not be cached. R2 remains private; credentials never reach the browser. Worker and DO never proxy media bytes. DO orchestrates deletion on discard or termination.

Previously issued signed URLs may remain valid until expiration if the objects still exist. Authentication for HLS requests, signed URL lifetimes, and revocation details remain open for security planning. The prototype's per-video cookies and saved-video library are not adopted by this decision.

## 8. Scheduling (84)

Each Room DO uses a single persistent alarm scheduled for the earliest room expiry, participant reconnection deadline or pending cleanup retry. The handler processes all due operations and reschedules the next deadline. Cleanup is idempotent and retryable, with progress persisted in SQLite. Failed cleanup cannot make a terminating room accessible. Video processing and upload scheduling are client-side. No Queues, Cron Triggers, Workflows or deployment-wide background processes.

## 9. Failure isolation (85)

| Failure              | Behaviour                                                   |
| -------------------- | ----------------------------------------------------------- |
| WebSocket loss       | Reconnect; existing video and voice continue where possible |
| R2 unavailable       | Video affected; chat and voice remain operational           |
| SFU/TURN unavailable | Voice affected; video and chat remain operational           |
| FFmpeg failure       | Upload affected; other features remain operational          |
| DO hibernation       | WebSockets remain established through Hibernation API       |
| DO restart           | Recover authoritative state from SQLite                     |
| Cleanup failure      | Room remains inaccessible; retry through alarms             |

Bound external request timeouts. Retry transient failures only when safe; non-idempotent operations require duplicate protection before automatic retry. No external fallback services or infrastructure redundancy in v1. Log server failures using Cloudflare native observability.

## 10. Deferred specifications

Database schema, event and HTTP contracts, media authentication, exact signed URL lifetimes, retry budgets, timeout values, supported media formats, resource limits, deployment configuration and test acceptance criteria are specified in later phases. This document records architecture decisions, not implementation or deployment verification.
