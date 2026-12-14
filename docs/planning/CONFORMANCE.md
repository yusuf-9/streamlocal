# Conformance matrix

Status: M0–M2 local verification on 2026-12-14, most recently on branch `feat/m2-text-chat`. The prototype baseline was assessed at `f12e2b1`.

The rows below record M0 evidence and the scope of later work. For later milestone rows still describing the prototype, the `Current` column records the baseline at `f12e2b1`. Those feature paths were retired from the M0 shell and their historical evidence carries no credit for later milestones. The owner approved this cutover and the scope of the shell in [DECISIONS.md](DECISIONS.md).

`Conforms` requires a passing automated test or recorded manual evidence. A passing legacy test does not count unless the test asserts the confirmed behaviour.

## Status legend

| Status       | Meaning                                                           |
| ------------ | ----------------------------------------------------------------- |
| Conforms     | Verified against the confirmed requirement                        |
| Partial      | Some required behaviour is present and correct                    |
| Legacy       | Implemented differently from the confirmed requirement            |
| Missing      | No implementation                                                 |
| Not verified | Implementation may exist, but provider/browser evidence is absent |
| Conflict     | Source documents disagree; arbitration required                   |

## Document arbitration

| Issue                                                                                                                     | Resolution                                                       | Status   |
| ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------- |
| Generic client/server playbooks recommend monorepo, ORM, brokers, CI, health endpoints, response envelopes                | Reference only, with labels in place                             | Approved |
| `ARCHITECTURE.md` says `src/client`, `src/server`, `src/shared`; `CODING_GUIDELINES.md` says preserve the existing layout | Keep `src/` + `worker/` per ADR 0002                             | Approved |
| `TESTING.md` requires GitHub Actions; `INFRASTRUCTURE.md` and `DECISIONS.md` remove CI                                    | No CI/CD; local hooks and manual deployment                      | Resolved |
| `VIDEO.md` mentions native HLS fallback; `SECURITY.md` says HLS.js only                                                   | HLS.js only                                                      | Resolved |
| `DATA.md` requires R2 verification; `VIDEO.md` trust client completion                                                    | Trust authorized client completion; no listing/HEAD verification | Resolved |
| `CONTRACTS.md` has stale standalone creation wording                                                                      | `POST /api/rooms/create-and-join`                                | Resolved |
| `TASKS.md` and `AGENTS.md` were referenced but absent                                                                     | Adopted on 2026-12-14                                            | Approved |

## Baseline and M0 verification

| Check                     | Prototype at `f12e2b1`                                                                    | M0 evidence                                                                                                                                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Typecheck and lint        | Passed                                                                                    | Standalone checks pass. In-memory ESLint probes reject forbidden relative imports, client aliases in shared code, and the Worker runtime in client code.                                                |
| Unit tests                | 101 passed against the prototype with fake Worker bindings                                | Vitest tests cover approved schema validation, auth, settings, authorization, Fetch, in-memory identity, and provider adapters.                                                                         |
| Workers integration       | Absent. A local probe returned 404 and still created both prototype tables.               | Local workerd verifies pristine lookup, rollback, initialization and re-entry after eviction, legacy preservation, HTTP boundaries, WS attachment serialization and R2-backed media fixtures.           |
| Chromium E2E              | Absent                                                                                    | Built routing, hydration, noindex, independent browser contexts, reload, and cross-origin redirect header stripping.                                                                                    |
| Production build          | One empty-root entry, a large client bundle warning, and a copied preview credential file | Four prerendered public pages and one empty-root room asset. Named production config contains `ROOMS` and the R2 binding. A dummy marker and preview credential files were absent from the output tree. |
| Formatting and hooks      | Prettier flagged 20 files. The hook ran only the prototype tests.                         | Formatting-only commit `b2fbf3c`. The hook enforces formatting on all branches and adds the approved main-branch gates.                                                                                 |
| Provider interoperability | Unverified                                                                                | Live Turnstile, SFU, TURN, R2 and provider log behavior remain future acceptance items.                                                                                                                 |

## Foundation

| Requirement                                                                                                            | Source                     | Current                                                                                                     | Target | Evidence required                                        |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------- | ------ | -------------------------------------------------------- |
| Single repository, package and Worker deployment                                                                       | ARCHITECTURE §2            | Conforms                                                                                                    | M0     | Named production build and binding inspection            |
| Client/server code cannot import each other; shared runtime-independent contracts                                      | ARCHITECTURE §2, CODING §6 | Conforms                                                                                                    | M0     | ESLint rejected four boundary probes                     |
| Approved stack: React, Vite, React Router declarative, Zustand, Zod, Tailwind, shadcn/ui, Lucide, Sonner, native fetch | CODING §2                  | Conforms within ADR 0001 shell scope                                                                        | M0     | Dependency audit and component/browser tests             |
| Shared Zod contracts are the source of truth and validate both sides                                                   | CONTRACTS §107             | Conforms for foundation contracts                                                                           | M0     | Shared, HTTP and WS boundary tests                       |
| Versioned transactional migrations; read-only lookup without schema                                                    | DATA §86                   | Conforms                                                                                                    | M0     | Local workerd rollback and re-entry after eviction       |
| Normalized SQLite tables and constraints                                                                               | DATA §87–95                | Conforms for stable M0 tables. Voice fields remain provisional.                                             | M0     | Local schema, foreign-key and enum tests                 |
| Configuration names and defaults per `INFRASTRUCTURE.md`                                                               | INFRASTRUCTURE             | Conforms                                                                                                    | M0     | Settings tests, drift test and production artifact check |
| No chat rate limiting                                                                                                  | PRD §9, DECISIONS          | Conforms. Six rapid `chat.send` submissions were persisted and acknowledged; no limiter or 429 path exists. | M2     | Burst integration test                                   |
| Public pages prerendered; room route client-rendered                                                                   | ARCHITECTURE §1, UX §1     | Conforms for the M0 shell                                                                                   | M0/M6  | Production output and Chromium route checks              |
| Routes `/`, `/about`, `/privacy`, `/terms`, `/room/:roomId`                                                            | UX §1                      | Conforms                                                                                                    | M0     | Direct requests and history navigation in Chromium       |
| Light/dark theme, system default, theme-only localStorage exception                                                    | UX §7                      | Conforms in the shell                                                                                       | M6     | Chromium storage and component fallback checks           |
| Test harness: Vitest unit/integration, Playwright E2E                                                                  | TESTING §1                 | Conforms                                                                                                    | M0     | Unit, local workerd and Playwright runs                  |

## Identity and admission

| Requirement                                                                      | Source                        | Current                                                                                                | Target | Evidence required                                  |
| -------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------ | ------ | -------------------------------------------------- |
| JWT in memory only; no localStorage/sessionStorage                               | SECURITY §134, PRD §2         | Conforms                                                                                               | M0     | Memory fixture, reload and isolated browser checks |
| Refresh/new tab requires new admission                                           | PRD §2, DECISIONS 43–44       | Conforms. Real multi-context browser flow covers reload and a separate context.                        | M1     | E2E refresh/new-tab tests                          |
| HS256, deployment secret ≥256 bits                                               | SECURITY §134                 | Conforms                                                                                               | M0     | JWT signature, algorithm and key checks            |
| Claims `sub`, `roomId`, `iat`, `exp`, `iss`, `aud`; expiry = room expiry         | SECURITY §134                 | Conforms. Unit tests verify the final valid millisecond and exact expiry.                              | M0     | JWT unit and workerd tests                         |
| WS auth via `room-v1` + JWT subprotocols; negotiate only `room-v1`               | SECURITY §135                 | Conforms. Origin, claims, room scope, membership, protocol selection and evicted attachments verified. | M0/M1  | Workerd upgrade and attachment checks              |
| Media auth via Authorization Bearer; no JWT query parameters                     | SECURITY §136                 | Conforms for the M0 boundary. Provider delivery belongs to M3/M4.                                      | M0/M3  | Workerd Bearer/307 and browser redirect tests      |
| Create-and-join endpoint only; no standalone creation                            | DECISIONS 96–97, 141          | Conforms. Integration covers creation and retired routes returning 404.                                | M1     | Legacy-route inventory and M1 integration tests    |
| Admission returns `{roomId, createdAt, expiresAt, participantId, token, isHost}` | CONTRACTS                     | Conforms. Both workflows validate against the shared response schema with no-store.                    | M1     | Contract test                                      |
| Names 1–30 code points, trimmed, Unicode, case-insensitively unique              | PRD §2, DATA §87              | Conforms. Shared validation and canonical Unicode 17 full folding verified.                            | M1     | Unicode/concurrency tests                          |
| Name conflict returns `NAME_TAKEN`                                               | CONTRACTS errors              | Conforms. Canonical and case-equivalent concurrent admissions reject duplicates.                       | M1     | Integration test                                   |
| Capacity default 20 including disconnected participants                          | INFRASTRUCTURE, DECISIONS 152 | Conforms. Defaults and a concurrent final-slot claim with reserved members verified.                   | M0/M1  | Config and capacity tests                          |
| Turnstile once per admission; create verifies once                               | SECURITY §141                 | Conforms locally. The provider fixture rejects repeat verification and covers denial.                  | M1     | Integration test                                   |

## Room lifecycle and host

| Requirement                                                              | Source                    | Current                                                                                          | Target | Evidence required             |
| ------------------------------------------------------------------------ | ------------------------- | ------------------------------------------------------------------------------------------------ | ------ | ----------------------------- |
| `ACTIVE → TERMINATING → TERMINATED`                                      | DOMAIN §2                 | Conforms. Terminal state revokes admission during retries and purge completes termination.       | M1     | State-transition tests        |
| 24-hour expiry from creation, including empty rooms                      | DOMAIN §2, PRD §3         | Conforms. Fixed deadline verified with local clock and alarm.                                    | M1     | Clock-driven test             |
| Host termination with confirmation                                       | DOMAIN §2, UX §6          | Conforms. Viewer rejection and browser host confirmation verified.                               | M1     | E2E test                      |
| Disconnect retains host for 120s; timely reconnect preserves             | DOMAIN §4                 | Conforms. Local reconnect just before the deterministic grace boundary preserves role.           | M1     | Grace/reconnect tests         |
| Explicit leave or grace expiry transfers to oldest connected participant | DOMAIN §4                 | Conforms. Browser leave and local grace expiry verified, including tied admission timestamps.    | M1     | Multi-browser E2E             |
| Vacant host becomes host on next connection                              | DOMAIN §4                 | Conforms. Initial reservation expiry leaves a vacancy until the next connection.                 | M1     | Integration test              |
| Explicit leave irreversible; old credentials cannot restore              | DOMAIN §3, PRD §3         | Conforms. Correlated acknowledgement, token rejection and name release verified.                 | M1     | E2E token-reuse test          |
| Join/leave/host changes produce transient system alerts                  | DOMAIN §9, UX §6          | Conforms. Isolated Chromium contexts observe Sonner notifications.                               | M1     | E2E toast test                |
| Cleanup persisted, retryable, idempotent; no access while terminating    | ARCHITECTURE §8, DATA §94 | Conforms. Simulated failure persists retry work across eviction, then succeeds against local R2. | M1     | Alarm/retry tests             |
| Cleanup ends with `storage.deleteAll()` and no alarm                     | DATA §86, OQ-09           | Conforms. Post-purge lookup and eviction leave zero application tables and no alarm.             | M1     | Post-purge storage inspection |
| Room IDs never reused                                                    | DOMAIN §2                 | Conforms. New UUID v4 per creation; lookup cannot initialize or resurrect storage.               | M1     | Code review                   |

## Realtime protocol

| Requirement                                                                    | Source                         | Current                                                                                                 | Target   | Evidence required                 |
| ------------------------------------------------------------------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------- | -------- | --------------------------------- |
| Envelope `{type, requestId, payload}`; acks correlate request IDs              | CONTRACTS §98                  | Conforms. Local wire tests and client timeout and late-confirmation tests passed.                       | M0/M1    | Shared contract and workerd tests |
| `domain.action` naming                                                         | CONTRACTS §98                  | Conforms                                                                                                | M0       | Contract and route inventory      |
| First frame is full snapshot                                                   | CONTRACTS §100                 | Conforms. Local WebSockets receive the snapshot before correlated lifecycle frames.                     | M1       | E2E first-frame test              |
| Snapshot includes messages, playback, participant playbacks and voice sessions | CONTRACTS §100                 | Conforms for M1/M2. Initial playback, empty collections, null media and full chat history are verified. | M1/M2/M5 | Snapshot schema tests             |
| Reconnect once per second within grace using same JWT                          | CONTRACTS §106                 | Conforms. Fake timers and isolated Chromium recovery verify cadence and no readmission.                 | M1       | Timing/E2E test                   |
| Request timeout from config; pending requests rejected on disconnect           | CONTRACTS §106, INFRASTRUCTURE | Conforms. Config, timeout, disconnection and no replay verified.                                        | M0/M1    | Config and M1 timeout tests       |
| No polling of authoritative state                                              | ARCHITECTURE §5                | Conforms. Reconnect uses snapshots; legacy status/renew/leave paths return 404.                         | M1       | Route inventory                   |
| Malformed messages get structured errors without closing                       | CONTRACTS §106                 | Conforms. Correlated invalid frames and oversized input return INVALID_INPUT.                           | M1       | Shared contract and workerd tests |
| Connection loss banner; no silent teardown of media/voice                      | UX §6, ARCHITECTURE §9         | Conforms for M1. Browser observes the non-blocking banner and resumes the same reservation.             | M1       | E2E network simulation            |

## Chat

| Requirement                                                     | Source                        | Current                                                                                                         | Target | Evidence required          |
| --------------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------- | ------ | -------------------------- |
| `chat.send` / `chat.sent` / `chat.message` over WS              | CONTRACTS §102                | Conforms. Shared schemas; sender gets only `chat.sent`, others get `chat.message`.                              | M2     | Contract/integration tests |
| Persist before ack; ack sender; broadcast others                | CONTRACTS §102                | Conforms. The insert commits before acknowledgement; a commit failure produces no ack or broadcast.             | M2     | Integration test           |
| Idempotency by `(participantId, clientMessageId)`               | DATA §88                      | Conforms. Duplicate, concurrent and post-eviction retries return the persisted message without rebroadcast.     | M2     | Duplicate retry test       |
| Full room-lifetime history in snapshot                          | PRD §8, CONTRACTS §100        | Conforms. Snapshot returns all messages in `(created_at, id)` order with departed attribution.                  | M2     | Snapshot test              |
| Max 2,000 characters                                            | INFRASTRUCTURE, DECISIONS 152 | Conforms. Default 2,000 code points; over-limit and malformed bodies return `CHAT_INVALID`.                     | M2     | Boundary tests             |
| No rate limiting                                                | PRD §9                        | Conforms. Six-submission burst accepted with no 429 or limiter path.                                            | M2     | Burst/no-429 test          |
| PENDING/SENT/FAILED, reconnect reconciliation, idempotent retry | DOMAIN §9, UX §5              | Conforms. Store, components and multi-context Chromium cover pending, failed retry and snapshot recovery.       | M2     | Store/component/E2E tests  |
| System alerts are outside persisted chat                        | DOMAIN §9                     | Conforms. Join, leave and host alerts remain toasts and never enter the message history.                        | M1     | Toast/history test         |
| URLs open in new tab; no rich text                              | PRD §8, UX §5                 | Conforms for chat. Only HTTP(S) URLs become links with `noopener noreferrer nofollow`; other schemes stay text. | M2     | Component/E2E test         |

## Voice

| Requirement                                               | Source                      | Current                                                                         | Target | Evidence required                  |
| --------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------- | ------ | ---------------------------------- |
| Signaling over room WebSocket                             | VOICE §1, CONTRACTS §105    | Legacy: REST `/audio/*`                                                         | M5     | Contract/route tests               |
| One SFU session and PeerConnection per participant        | VOICE §1                    | Legacy/Not verified: publisher and receiver sessions                            | M5     | Mocked provider test; manual check |
| TURN credentials default 86,400s                          | VOICE §132                  | Legacy: capped 3,600s                                                           | M5     | Config/unit test                   |
| Listen-only when microphone denied                        | VOICE §11, PRD §7           | Partial                                                                         | M5     | E2E permission test                |
| Default unmuted subject to permission                     | PRD §7, VOICE §131          | Prototype allowed unmuted participants; M5 verifies consent and actual capture. | M5     | E2E test                           |
| Speaking detection client-only; no server events/state    | DECISIONS 82/130, VOICE §22 | Legacy: server stores and broadcasts speaking                                   | M5     | Contract/schema audit              |
| Mute server-managed; mute survives same-instance recovery | VOICE §127–128              | Partial                                                                         | M5     | Recovery test                      |
| No individual volume controls                             | PRD §7                      | Legacy: per-participant volume                                                  | M5     | UI audit                           |
| Bounded recovery and manual retry                         | VOICE §128                  | Partial                                                                         | M5     | Failure tests                      |
| Provider contract verified (OQ-05)                        | OPEN_QUESTIONS              | Not verified                                                                    | M5     | Recorded provider evidence         |

## Video upload

| Requirement                                                     | Source                        | Current                                                                     | Target | Evidence required              |
| --------------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------------------- | ------ | ------------------------------ |
| Upload over WS `upload.*` contracts                             | CONTRACTS §104                | Legacy: REST `/videos/*`                                                    | M3     | Contract/route tests           |
| PROCESSING/UPLOADING/INTERRUPTED/COMPLETED/DISCARDING           | DOMAIN §5                     | Legacy: `uploading`/`complete` only                                         | M3     | State tests                    |
| Complete segmentation before upload; keep in memory             | VIDEO §109, DECISIONS 109/116 | Conforms                                                                    | M3     | Scheduler test                 |
| Stream copy only; no transcode                                  | VIDEO §5                      | Conforms                                                                    | M3     | FFmpeg command/evidence        |
| One video, one audio if present, optional subtitle              | VIDEO §5                      | Partial                                                                     | M3     | Fixture tests                  |
| 4 concurrent uploads                                            | VIDEO §110                    | Legacy: sequential                                                          | M3     | Scheduler test                 |
| Contiguous published prefix; no playlist gaps                   | VIDEO §110                    | Partial                                                                     | M3     | Out-of-order test              |
| Initial threshold 60s or completion                             | VIDEO §112                    | Legacy: 120s default                                                        | M3     | Clock test                     |
| Client-trusted completion; no R2 verification                   | VIDEO §115, DECISIONS 115     | Legacy: HEAD verification                                                   | M3     | Code/test audit                |
| Discard with confirmation, reset, cleanup and upload block      | VIDEO §119                    | Missing                                                                     | M3     | Integration/E2E test           |
| Interrupted upload retained; host transfer keep/discard         | DOMAIN §5, VIDEO §113         | Legacy: deletes incomplete media on host removal                            | M3     | Recovery test                  |
| 2 GB decimal default, configurable                              | VIDEO §121, SECURITY §141     | Conforms for M0 config. File admission and upload enforcement belong to M3. | M0/M3  | Config and M3 boundary tests   |
| Single stable `playlist.m3u8`, EVENT → VOD in place             | VIDEO §111, OQ-03             | Legacy: `live.m3u8` + `playlist.m3u8`                                       | M3     | Playlist test                  |
| Every playlist/media request → Worker 307 signed GET            | ARCHITECTURE §7               | Legacy: playlists proxied; different paths                                  | M3     | Redirect/R2 test               |
| Private R2; no proxying media bytes                             | SECURITY §136                 | Partial                                                                     | M3     | Test/manual evidence           |
| Media path `/api/rooms/:roomId/videos/:videoId/media/:filename` | CONTRACTS                     | Legacy: `/media/...`, `/playlists/...`                                      | M3     | Route tests                    |
| Cleanup after outstanding signed PUTs (OQ-02)                   | OPEN_QUESTIONS                | Not verified                                                                | M3     | Recorded race/cleanup evidence |

## Video playback

| Requirement                                                    | Source                     | Current                             | Target | Evidence required      |
| -------------------------------------------------------------- | -------------------------- | ----------------------------------- | ------ | ---------------------- |
| HLS.js only                                                    | SECURITY §136, DECISIONS   | Conforms                            | M4     | Code audit             |
| Server-initiated first playback including host                 | CONTRACTS §103, VIDEO §112 | Partial                             | M4     | Integration test       |
| Host play/pause/seek authoritative; viewer controls local      | DOMAIN §7, PRD §6          | Partial                             | M4     | E2E multi-context test |
| Late join/reconnect snapshot rules (IDLE/PLAYING/PAUSED/ENDED) | VIDEO §114                 | Legacy: no ENDED handling           | M4     | E2E cases              |
| Position reports every 5s and on transitions                   | CONTRACTS §103             | Missing                             | M4     | Contract/timing tests  |
| Participant list shows timestamp and status                    | UX §4                      | Missing                             | M4     | Component/E2E test     |
| Manual sync with host only; no auto correction                 | DOMAIN §7, PRD §6          | Missing                             | M4     | E2E test               |
| Frontier buffering and resume; ended does not close room       | DOMAIN §7, VIDEO §114      | Partial                             | M4     | Transition tests       |
| Subtitle toggle, authorized fetch, failure isolation           | VIDEO §122                 | Partial                             | M4     | E2E test               |
| No speed/quality/PiP/download UI                               | PRD §6                     | Browser behavior remains unverified | M4     | UI audit               |

## UX, testing and operations

| Requirement                                                   | Source         | Current                                                                             | Target | Evidence required                                          |
| ------------------------------------------------------------- | -------------- | ----------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------- |
| Public header/footer and static SEO pages                     | UX §1          | Missing                                                                             | M6     | Build/output test                                          |
| Room layout: video left, participants above chat              | UX §2          | Partial                                                                             | M6     | Component/E2E test                                         |
| Mobile tabs with unread count                                 | UX §2/§5       | Missing                                                                             | M6     | Responsive E2E                                             |
| Confirmations for host leave/terminate/discard                | UX §6          | M1 host leave and terminate conform. Discard confirmation belongs to M3.            | M6     | E2E tests                                                  |
| Accessibility: focus, labels, non-colour cues, reduced motion | UX §7          | Partial                                                                             | M6     | Accessibility checks                                       |
| Integration tests with real local DO SQLite/R2/WebSockets     | TESTING §1     | Conforms                                                                            | M0     | Workerd SQL, R2, HTTP and WebSocket tests                  |
| Playwright E2E with isolated contexts                         | TESTING §1     | Conforms                                                                            | M0     | Chromium suite                                             |
| Provider boundaries mocked; no production calls               | TESTING §3     | Conforms for M0                                                                     | M0     | Injected provider fixtures and loopback-only browser tests |
| Manual browser/device/large-file/SFU acceptance               | TESTING §5     | Missing                                                                             | M6     | Recorded evidence                                          |
| Local quality gates and manual deployment; no CI/CD           | INFRASTRUCTURE | Conforms for local gates and deployment config. Live deployment remains unverified. | M0     | Scripts, hook and build inspection                         |
| No structured logging subsystem; never log secrets            | SECURITY §142  | Conforms for M0                                                                     | M0     | Sanitized error regression and source audit                |
| README self-hosting and cost documentation                    | INFRASTRUCTURE | Partial                                                                             | M6     | Owner review                                               |

---

## Owner decisions recorded on 2026-12-14

| ID   | Decision                                                                                                                                                    | Disposition                                      |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| C-01 | Keep `src/` + `worker/` layout and record the deviation from `ARCHITECTURE.md`                                                                              | Approved. Keep `src/` + `worker/` per ADR 0002.  |
| C-02 | Treat generic codebase playbooks as non-binding                                                                                                             | Approved. Both playbooks are reference material. |
| C-03 | Reconstructed `TASKS.md`, `AGENTS.md` and this matrix become the working plan                                                                               | Approved with the baseline and scope amendments. |
| C-04 | Execution order M0 → M1 → M2 → M5 → M3 → M4 → M6                                                                                                            | Approved. Retain the milestone IDs.              |
| C-05 | Scope of approved UI stack: full Tailwind/shadcn/Lucide/RTL adoption vs minimal required styling                                                            | Approved. ADR 0001 shell scope and basic theme.  |
| C-06 | Whether `docs/engineering/CLIENT_CODEBASE_ARCHITECTURE.md` and `SERVER_CODEBASE_ARCHITECTURE.md` should be moved to a `reference/` folder or marked clearly | Approved. Label the playbooks in place.          |

## M1 local acceptance — 2026-12-14

Local acceptance ran on `feat/m1-room-lifecycle` from `main` at `4731ee0`, on Debian 13 with Node 22.17.0, npm 10.9.2, local workerd and Chromium 160.0.8195.19. Browser tests use Wrangler locally with mocked Turnstile boundaries and real SQLite Durable Objects and WebSockets. The browser test assets build into `dist/e2e`, separate from the deployable assets. The integration suite uses a controlled clock and real local R2.

- M1.1–M1.3 exercised room creation and joining through the public endpoints. Workerd validated single Siteverify invocation, rejection, bounded input, exact response shape, Unicode collisions and concurrent final-slot claims.
- M1.4–M1.6 verified valid and rejected upgrades, structured malformed-frame errors, snapshot ordering, live attachment recovery after forced eviction, same-identity reconnect, stale socket fencing, leave revocation and deterministic host succession.
- M1.7–M1.8 verified host-only termination, acknowledgement before closure, elapsed expiry, persistent cleanup retry across eviction, R2 prefix deletion and complete SQLite and alarm purge.
- Browser cases for M1.9–M1.10 cover admission without a URL change, invitations, room membership, refresh, recovery without readmission, toasts, host transfer, closure and unavailable rooms. Removed status, renewal and REST leave paths remain 404.
- The headed browser walkthrough submitted host admission with the keyboard, joined from a separate 390 × 844 viewport, inspected the 1280 × 800 desktop and mobile layouts, checked timestamps and no horizontal overflow, verified Cancel focus and Escape focus restoration, then confirmed closure on both pages. Production providers and other browsers remain part of the later acceptance gates.
- Final quality gates passed using `nvm use 22`. Typecheck, lint, format check, the three test suites, aggregate `npm test`, and the build all passed. The aggregate run covered 67 unit, 18 Workerd integration and 4 Chromium tests. Workerd also proves that an unrecognised host frame is rejected without terminating the room.
- Public settings are compiled from the selected Wrangler environment: local builds merge the ignored `.dev.vars` used by `wrangler dev`, while a named deployment (`CLOUDFLARE_ENV`) compiles only its declared environment vars. A deployed environment must therefore declare its public values, such as `TURNSTILE_SITE_KEY`, in `wrangler.jsonc` rather than in `.dev.vars`.

## M2 local acceptance — 2026-12-14

Local acceptance ran on `feat/m2-text-chat` from `main` at `52690de`, on Debian 13 with Node 22.17.0, npm 10.9.2, local workerd and Chromium 160.0.8195.19. Integration tests use real local Durable Object SQLite and WebSockets; Chromium tests run against local Wrangler with mocked Turnstile and isolated browser contexts.

- M2.1–M2.2: workerd verified commit-before-acknowledgement, sender-only `chat.sent`, excluded-sender `chat.message` broadcast and persisted message equality. Duplicate, concurrent and post-eviction submissions with the same `(participantId, clientMessageId)` returned the existing message without another broadcast. An injected SQLite failure produced `UNAVAILABLE` with no row, acknowledgement or broadcast, and the socket remained usable for retry. Termination and expiry purged chat storage.
- M2.3–M2.4: snapshots returned the full room-lifetime history in `(created_at, id)` order, including departed participants' attribution across leave, rejoin and host succession. The default 2,000 code-point boundary, whitespace-only, malformed Unicode, empty and over-limit bodies were covered; six rapid submissions were accepted without a limiter or 429 path. Lifecycle frames remain bounded to 4,096 bytes while chat frames admit the configured 2,000-character body within 16,384 bytes.
- M2.5: store and jsdom component tests cover pending/failed projection, reconciliation without duplication, retry with the original client message id, safe link rendering, Enter/Shift+Enter, IME composition, disconnected sends and the new-message indicator. Chromium multi-context checks observed PENDING opacity settling to SENT after a delayed acknowledgement, failed-message retry persisted exactly once, HTTP(S)-only links in a new tab, reconnection restoring history in order and sending again after recovery.
- M2.6: the existing version-1 `chat_messages` table already matched `DATA.md`, so no migration was required. Route inventory continues to return 404 for the superseded `/api/rooms/:roomId/chat` path, and no cursor, pagination, rate-limit state or legacy chat frame remains.
- Final quality gates passed using `nvm use 22`: typecheck, lint, format check, 95 unit, 25 workerd integration and 6 Chromium tests, aggregate `npm test`, and the build. No headed device walkthrough was repeated for this slice; mobile tabs, the global unread count and cross-browser/provider acceptance remain M6 gates.
