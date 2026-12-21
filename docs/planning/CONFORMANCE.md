# Conformance matrix

Status: M0–M3, M5 and M6 local verification, most recently with session-persistence acceptance on branch `feat/accessibility-public-content` on 2026-12-18. The prototype baseline was assessed at `f12e2b1`.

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
| Unit tests                | 101 passed against the prototype with fake Worker bindings                                | Vitest tests cover approved schema validation, auth, settings, authorization, Fetch, per-tab sessionStorage identity and refresh preflight, and provider adapters.                                      |
| Workers integration       | Absent. A local probe returned 404 and still created both prototype tables.               | Local workerd verifies pristine lookup, rollback, initialization and re-entry after eviction, legacy preservation, HTTP boundaries, WS attachment serialization and R2-backed media fixtures.           |
| Chromium E2E              | Absent                                                                                    | Built routing, hydration, noindex, independent browser contexts, reload, and cross-origin redirect header stripping.                                                                                    |
| Production build          | One empty-root entry, a large client bundle warning, and a copied preview credential file | Four prerendered public pages and one empty-root room asset. Named production config contains `ROOMS` and the R2 binding. A dummy marker and preview credential files were absent from the output tree. |
| Formatting and hooks      | Prettier flagged 20 files. The hook ran only the prototype tests.                         | Formatting-only commit `b2fbf3c`. The hook enforces formatting on all branches and adds the approved main-branch gates.                                                                                 |
| Provider interoperability | Unverified                                                                                | Live Turnstile, SFU, TURN, R2 and provider log behavior remain future acceptance items.                                                                                                                 |

## Foundation

| Requirement                                                                                                            | Source                     | Current                                                                                                     | Target | Evidence required                                                |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------- |
| Single repository, package and Worker deployment                                                                       | ARCHITECTURE §2            | Conforms                                                                                                    | M0     | Named production build and binding inspection                    |
| Client/server code cannot import each other; shared runtime-independent contracts                                      | ARCHITECTURE §2, CODING §6 | Conforms                                                                                                    | M0     | ESLint rejected four boundary probes                             |
| Approved stack: React, Vite, React Router declarative, Zustand, Zod, Tailwind, shadcn/ui, Lucide, Sonner, native fetch | CODING §2                  | Conforms within ADR 0001 shell scope                                                                        | M0     | Dependency audit and component/browser tests                     |
| Shared Zod contracts are the source of truth and validate both sides                                                   | CONTRACTS §107             | Conforms for foundation contracts                                                                           | M0     | Shared, HTTP and WS boundary tests                               |
| Versioned transactional migrations; read-only lookup without schema                                                    | DATA §86                   | Conforms                                                                                                    | M0     | Local workerd rollback and re-entry after eviction               |
| Normalized SQLite tables and constraints                                                                               | DATA §87–95                | Conforms for stable M0 tables. Voice fields remain provisional.                                             | M0     | Local schema, foreign-key and enum tests                         |
| Configuration names and defaults per `INFRASTRUCTURE.md`                                                               | INFRASTRUCTURE             | Conforms                                                                                                    | M0     | Wrangler precedence tests and Worker/browser artifact inspection |
| No chat rate limiting                                                                                                  | PRD §9, DECISIONS          | Conforms. Six rapid `chat.send` submissions were persisted and acknowledged; no limiter or 429 path exists. | M2     | Burst integration test                                           |
| Public pages prerendered; room route client-rendered                                                                   | ARCHITECTURE §1, UX §1     | Conforms                                                                                                    | M0/M6  | Production artifacts and headed browser route checks             |
| Routes `/`, `/about`, `/privacy`, `/terms`, `/room/:roomId`                                                            | UX §1                      | Conforms                                                                                                    | M0     | Direct requests and history navigation in Chromium               |
| Light/dark theme, system default, theme-only localStorage exception                                                    | UX §7                      | Conforms                                                                                                    | M6     | Chromium storage, theme and component fallback checks            |
| Test harness: Vitest unit/integration, Playwright E2E                                                                  | TESTING §1                 | Conforms                                                                                                    | M0     | Unit, local workerd and Playwright runs                          |

## Identity and admission

| Requirement                                                                                                                     | Source                                                    | Current                                                                                                                                                                    | Target | Evidence required                               |
| ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----------------------------------------------- |
| Admission JWT only in per-tab sessionStorage with memory fallback; never localStorage, cookies or URLs                          | SECURITY §134, PRD §2, DECISIONS 43–44/76 amendment       | Conforms. Validated store covers persistence, cleanup, blocked storage and malformed records; Chromium checks per-tab isolation and absent localStorage/cookies.           | M0/M1  | Storage, component, workerd and browser checks  |
| Refresh revalidates stored admission and auto-rejoins; definitive rejection or missing room falls back; new tab needs admission | PRD §2, DOMAIN §3, UX §1/§7, DECISIONS 43–44/76 amendment | Conforms. Read-only workerd membership checks and Chromium host refresh, automatic rejoin without readmission, stale-token fallback and new-tab isolation verify outcomes. | M1     | Integration and E2E refresh/rejoin checks       |
| HS256, deployment secret ≥256 bits                                                                                              | SECURITY §134                                             | Conforms                                                                                                                                                                   | M0     | JWT signature, algorithm and key checks         |
| Claims `sub`, `roomId`, `iat`, `exp`, `iss`, `aud`; expiry = room expiry                                                        | SECURITY §134                                             | Conforms. Unit tests verify the final valid millisecond and exact expiry.                                                                                                  | M0     | JWT unit and workerd tests                      |
| WS auth via `room-v1` + JWT subprotocols; negotiate only `room-v1`                                                              | SECURITY §135                                             | Conforms. Origin, claims, room scope, membership, protocol selection and evicted attachments verified.                                                                     | M0/M1  | Workerd upgrade and attachment checks           |
| Media auth via Authorization Bearer; no JWT query parameters                                                                    | SECURITY §136                                             | Conforms for the M0 boundary. Provider delivery belongs to M3/M4.                                                                                                          | M0/M3  | Workerd Bearer/307 and browser redirect tests   |
| Create-and-join endpoint only; no standalone creation                                                                           | DECISIONS 96–97, 141                                      | Conforms. Integration covers creation and retired routes returning 404.                                                                                                    | M1     | Legacy-route inventory and M1 integration tests |
| Admission returns `{roomId, createdAt, expiresAt, participantId, token, isHost}`                                                | CONTRACTS                                                 | Conforms. Both workflows validate against the shared response schema with no-store.                                                                                        | M1     | Contract test                                   |
| Names 1–30 code points, trimmed, Unicode, case-insensitively unique                                                             | PRD §2, DATA §87                                          | Conforms. Shared validation and canonical Unicode 17 full folding verified.                                                                                                | M1     | Unicode/concurrency tests                       |
| Name conflict returns `NAME_TAKEN`                                                                                              | CONTRACTS errors                                          | Conforms. Canonical and case-equivalent concurrent admissions reject duplicates.                                                                                           | M1     | Integration test                                |
| Capacity default 20 including disconnected participants                                                                         | INFRASTRUCTURE, DECISIONS 152                             | Conforms. Defaults and a concurrent final-slot claim with reserved members verified.                                                                                       | M0/M1  | Config and capacity tests                       |
| Turnstile once per admission; create verifies once                                                                              | SECURITY §141                                             | Conforms locally. The provider fixture rejects repeat verification and covers denial.                                                                                      | M1     | Integration test                                |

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

| Requirement                                                                    | Source                         | Current                                                                                                                              | Target   | Evidence required                     |
| ------------------------------------------------------------------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | -------- | ------------------------------------- |
| Envelope `{type, requestId, payload}`; acks correlate request IDs              | CONTRACTS §98                  | Conforms. Local wire tests and client timeout and late-confirmation tests passed.                                                    | M0/M1    | Shared contract and workerd tests     |
| `domain.action` naming                                                         | CONTRACTS §98                  | Conforms                                                                                                                             | M0       | Contract and route inventory          |
| First frame is full snapshot                                                   | CONTRACTS §100                 | Conforms. Local WebSockets receive the snapshot before correlated lifecycle frames.                                                  | M1       | E2E first-frame test                  |
| Snapshot includes messages, playback, participant playbacks and voice sessions | CONTRACTS §100                 | Conforms for M1/M2. Initial playback, empty collections, null media and full chat history are verified.                              | M1/M2/M5 | Snapshot schema tests                 |
| Reconnect once per second within grace using same JWT                          | CONTRACTS §106                 | Conforms. Fake timers and isolated Chromium recovery verify cadence, refresh revalidation and no readmission.                        | M1       | Timing/E2E test                       |
| Request timeout from config; pending requests rejected on disconnect           | CONTRACTS §106, INFRASTRUCTURE | Conforms. Config, timeout, disconnection and no replay verified.                                                                     | M0/M1    | Config and M1 timeout tests           |
| No polling of authoritative state                                              | ARCHITECTURE §5                | Conforms. Reconnect uses snapshots; refresh performs one read-only membership preflight; legacy status/renew/leave paths return 404. | M1       | Route inventory and integration tests |
| Malformed messages get structured errors without closing                       | CONTRACTS §106                 | Conforms. Correlated invalid frames and oversized input return INVALID_INPUT.                                                        | M1       | Shared contract and workerd tests     |
| Connection loss banner; no silent teardown of media/voice                      | UX §6, ARCHITECTURE §9         | Conforms for M1. Browser observes the non-blocking banner and resumes the same reservation.                                          | M1       | E2E network simulation                |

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

| Requirement                                               | Source                      | Current                                                                                                                                                                                                                                                                                   | Target | Evidence required                                     |
| --------------------------------------------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----------------------------------------------------- |
| Signaling over room WebSocket                             | VOICE §1, CONTRACTS §105    | Conforms. Separate publisher and subscriber WebSocket commands identify each attempt. Legacy REST routes return 404.                                                                                                                                                                      | M5     | Contract and Workerd route tests                      |
| One SFU session and PeerConnection per stream             | VOICE §125                  | Conforms. Two receivers with identical mids and a microphone use three sessions. Replacement, late removals and closure are isolated per stream.                                                                                                                                          | M5     | Workerd and client tests                              |
| TURN credentials default 86,400s                          | VOICE §132                  | Conforms. Default and provider maximum tested, with default accepted by live TURN.                                                                                                                                                                                                        | M5     | Config, adapter and development TURN checks           |
| Listen-only when microphone denied                        | VOICE §11, PRD §7           | Conforms. A listener received real audio with capture denied and enabled the microphone later in the mocked browser check.                                                                                                                                                                | M5     | Chromium and development provider checks              |
| Default unmuted subject to permission                     | PRD §7, VOICE §131          | Conforms. Capture publishes an enabled microphone before the user mutes.                                                                                                                                                                                                                  | M5     | Chromium and development provider checks              |
| Speaking detection client-only; no server events/state    | DECISIONS 82/130, VOICE §22 | Conforms. RMS, threshold hold, local-only analysis unlock and resource cleanup are verified. Speaking is absent from signaling and SQLite.                                                                                                                                                | M5     | Unit, contract and Workerd snapshot tests             |
| Mute server-managed; mute survives same-instance recovery | VOICE §127–128              | Conforms. Mute retains the publication, recovers from a lost acknowledgement on the same peer and survives replacement without readmission.                                                                                                                                               | M5     | Chromium and Workerd                                  |
| Microphone control and participant status                 | UX §2, §4                   | Conforms. The room header contains the microphone control. Participant rows expose the microphone state independently of voice connectivity and speaking. Two listeners can see different connection states for the same publisher. Track attachment alone does not show Voice connected. | M5     | Chromium, unit labels and development provider checks |
| Durable closure after interrupted track allocation        | VOICE §129                  | Conforms. Empty inspection keeps cleanup pending. A discovered mid survives an interrupted close and eviction.                                                                                                                                                                            | M5     | Workerd and SFU adapter tests                         |
| No individual volume controls                             | PRD §7                      | Conforms. Voice controls are limited to microphone, recovery and autoplay.                                                                                                                                                                                                                | M5     | Room UI audit                                         |
| Bounded recovery and manual retry                         | VOICE §128                  | Conforms. Chromium verified mute retention, manual retry, independent subscription retry and scoped publisher closure after room reconnect.                                                                                                                                               | M5     | Chromium failure and recovery                         |
| Provider contract verified (OQ-05)                        | OPEN_QUESTIONS              | Conforms for the documented M5 exchange. Development TURN and SFU interoperated with Chromium in two isolated contexts.                                                                                                                                                                   | M5     | Provider specification and recorded development check |

## Video upload

| Requirement                                                     | Source                        | Current                                                                                                                                                 | Target | Evidence required                             |
| --------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------- |
| Upload over WS `upload.*` contracts                             | CONTRACTS §104                | Conforms. Shared frames, authenticated host-only commands and no legacy upload routes.                                                                  | M3     | Contract/route tests                          |
| PROCESSING/UPLOADING/INTERRUPTED/COMPLETED/DISCARDING           | DOMAIN §5                     | Conforms. Workerd covers progress, interruption, completion and discard.                                                                                | M3     | State tests                                   |
| Complete segmentation before upload; keep in memory             | VIDEO §109, DECISIONS 109/116 | Conforms. Chromium calls WASM before the first PUT and keeps output in memory.                                                                          | M3     | Scheduler test                                |
| Stream copy only; no transcode                                  | VIDEO §5                      | Conforms. H.264, VP9 and AV1 fixtures and the local 235 MB source were stream-copied.                                                                   | M3     | FFmpeg command/evidence                       |
| One video, one audio if present, optional subtitle              | VIDEO §5                      | Conforms. Chromium verified silent video, AAC selection despite an unsupported audio track, and SubRip to WebVTT.                                       | M3     | Fixture tests                                 |
| 4 concurrent uploads                                            | VIDEO §110                    | Conforms. Scheduler defaults to four upload lanes and bounds active concurrency.                                                                        | M3     | Scheduler test                                |
| Contiguous published prefix; no playlist gaps                   | VIDEO §110                    | Conforms. Out-of-order completion waits for the gap before publishing progress.                                                                         | M3     | Out-of-order test                             |
| Initial threshold 60s or completion                             | VIDEO §112                    | Conforms. Workerd verified exactly one start at 60 seconds or short-video completion.                                                                   | M3     | Clock test                                    |
| Client-trusted completion; no R2 verification                   | VIDEO §115, DECISIONS 115     | Conforms. Workerd completes an authorized short video without existing R2 objects.                                                                      | M3     | Code/test audit                               |
| Discard with immediate replacement and independent cleanup      | VIDEO §119                    | Conforms. Local Workerd verified that a replacement survives cleanup of the retired video.                                                              | M3     | Integration/E2E test                          |
| Interrupted upload retained; host transfer keep/discard         | DOMAIN §5, VIDEO §113         | Conforms. Workerd verifies successor retention and discard rights and rejects successor resume.                                                         | M3     | Recovery test                                 |
| 2 GB decimal default, configurable                              | VIDEO §121, SECURITY §141     | Conforms. Client and Worker validate the configurable decimal source limit.                                                                             | M0/M3  | Config and M3 boundary tests                  |
| Single stable `playlist.m3u8`, EVENT → VOD in place             | VIDEO §111, OQ-03             | Conforms. Chromium refreshed EVENT at the Worker URL and played through the final VOD update.                                                           | M3     | Playlist test                                 |
| Every playlist/media request → Worker 307 signed GET            | ARCHITECTURE §7               | Conforms. Workerd verifies 307 and Chromium verifies the development R2 range redirect.                                                                 | M3     | Redirect/R2 test                              |
| Private R2; no proxying media bytes                             | SECURITY §136                 | Conforms. Browser PUT and redirect paths send media directly to storage.                                                                                | M3     | Test/manual evidence                          |
| Media path `/api/rooms/:roomId/videos/:videoId/media/:filename` | CONTRACTS                     | Conforms. The canonical path authorizes by membership and published object; legacy paths are absent.                                                    | M3     | Route tests                                   |
| Unconditional browser PUT grants                                | VIDEO §110, CONTRACTS §104    | Conforms. Workerd grants sign only the host without creating objects. Chromium completed an upload without sending `If-Match`.                          | M3     | Workerd and Chromium                          |
| Cleanup after outstanding signed PUTs (OQ-02)                   | VIDEO §119, OPEN_QUESTIONS    | Partial. Workerd verified immediate deletion and a delayed sweep after eviction. Media that arrives after the sweep depends on bucket lifecycle expiry. | M3/M6  | Workerd race test and deployed lifecycle rule |

## Video playback

| Requirement                                                    | Source                     | Current  | Target | Evidence required                                          |
| -------------------------------------------------------------- | -------------------------- | -------- | ------ | ---------------------------------------------------------- |
| HLS.js only                                                    | SECURITY §136, DECISIONS   | Conforms | M4     | Chromium HLS.js decoding and unsupported-browser test      |
| Server-initiated first playback including host                 | CONTRACTS §103, VIDEO §112 | Conforms | M4     | Workerd threshold, duplicate progress and short completion |
| Host play/pause/seek authoritative; viewer controls local      | DOMAIN §7, PRD §6          | Conforms | M4     | Workerd authorization and two-context controls             |
| Late join/reconnect snapshot rules (IDLE/PLAYING/PAUSED/ENDED) | VIDEO §114                 | Conforms | M4     | Workerd snapshots, Chromium reconnect and component tests  |
| Position reports every 5s and on transitions                   | CONTRACTS §103             | Conforms | M4     | Fake-clock timing, frame schema and Workerd broadcast      |
| Participant list shows timestamp and status                    | UX §4                      | Conforms | M4     | Chromium participant list and frozen-position unit test    |
| Manual sync with host only; no auto correction                 | DOMAIN §7, PRD §6          | Conforms | M4     | Headed local drift and multi-context sync test             |
| Frontier buffering and resume; ended does not close room       | DOMAIN §7, VIDEO §114      | Conforms | M4     | Delayed final playlist and Chromium replay                 |
| Subtitle toggle, authorized fetch, failure isolation           | VIDEO §122                 | Conforms | M4     | Native cues, 404 recovery and redirect header checks       |
| No speed/quality/PiP/download UI                               | PRD §6                     | Conforms | M4     | Custom control audit and Chromium playback                 |

## UX, testing and operations

| Requirement                                                   | Source         | Current                                                                                                                                                                                                       | Target | Evidence required                                                      |
| ------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------- |
| Public header/footer and static SEO pages                     | UX §1          | Conforms. Header links to the repository; footer credits Yusuf and keeps About, Privacy and Terms.                                                                                                            | M6     | Production HTML, direct requests and metadata updates                  |
| Room layout: video left, participants above chat              | UX §2          | Conforms                                                                                                                                                                                                      | M6     | Desktop Chromium geometry and headed walkthroughs                      |
| Mobile tabs with unread count                                 | UX §2/§5       | Conforms. Compact layouts list Participants before Chat and select Participants by default.                                                                                                                   | M6     | Portrait and landscape E2E, draft retention and keyboard tabs          |
| Confirmations for host leave/terminate/discard                | UX §6          | Conforms                                                                                                                                                                                                      | M6     | Chromium cancel, confirm, Escape and focus restoration                 |
| Subsystem-local room error feedback and recovery              | UX §6          | Conforms. Persistent connection banner, inline voice retry and capture notice, player error overlay, upload inline failure and red inline admission errors are covered by unit, component and Chromium tests. | M6     | Unit/component tests, Chromium suite and 2026-12-17 verification below |
| Accessibility: focus, labels, non-colour cues, reduced motion | UX §7          | Conforms                                                                                                                                                                                                      | M6     | Reduced-motion and keyboard checks, accessible actions and text status |
| Integration tests with real local DO SQLite/R2/WebSockets     | TESTING §1     | Conforms                                                                                                                                                                                                      | M0     | Workerd SQL, R2, HTTP and WebSocket tests                              |
| Playwright E2E with isolated contexts                         | TESTING §1     | Conforms                                                                                                                                                                                                      | M0     | Chromium suite                                                         |
| Provider boundaries mocked; no production calls               | TESTING §3     | Conforms                                                                                                                                                                                                      | M0     | Automated loopback fixtures and isolated provider adapters             |
| Manual browser/device/large-file/SFU acceptance               | TESTING §5     | Partial. Headed Linux checks, near-limit WASM preparation and development relay verified. Release provider and device checks remain open.                                                                     | M6     | M6 evidence below and release checks from TESTING §5                   |
| Local quality gates and manual deployment; no CI/CD           | INFRASTRUCTURE | Conforms for local gates and deployment config. Live deployment remains unverified.                                                                                                                           | M0     | Scripts, hook and build inspection                                     |
| Sanitized client error reports only, credentials excluded     | SECURITY §142  | Conforms                                                                                                                                                                                                      | OQ-19  | D1 retention and validation, API, HLS and microphone reference checks  |
| README self-hosting and cost documentation                    | INFRASTRUCTURE | Conforms. Provisioning, deployment, limits and costs documented.                                                                                                                                              | M6     | Infrastructure checklist and Cloudflare documentation review           |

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

## M5 local and development provider acceptance — 2026-12-14

- M5.1 and M5.6: checked the Cloudflare Connection API, OpenAPI schema, negotiation, error codes and TURN limits documented in [VOICE.md](../specs/VOICE.md). Development endpoints issued TURN credentials for 86,400 seconds and created an SFU session. On Debian 13, Node 22.17.0 and Chromium, a loopback Wrangler room used two independent browser contexts with forced TURN relay. The host published a synthetic microphone and the listener denied microphone access. The listener's WebRTC statistics confirmed audio packets received after the SFU offer and answer. Host termination closed both PeerConnections and showed the room-closed page.
- M5.2–M5.3: shared schemas enforce exact request, reply and event payloads. Local Workerd SQLite/WebSocket tests verified publication and subscription, cross-room rejection, renegotiation fencing, snapshot redaction, transactional migration and persistent forced-close retries. Temporary voice failure did not end the room.
- M5.4–M5.5 and M5.7: isolated Chromium contexts with mocked providers verified listen-only access, capture enabled later on the existing session, unmuted default, mute retention on replacement and absence of any new room admission in recovery. Unit tests verified capture constraints, local RMS sampling, hold duration and timer release. Current room routes reject the retired audio REST endpoints.
- Automated tests use only loopback provider fixtures. The development interoperability check used the configured development SFU/TURN resources, fake audio input and mocked local Turnstile. The production provider, physical microphone and cross-browser/device matrix remain M6 acceptance.

- M5 review verification on 2026-12-14 used Node 24.24.0, local Workerd and Chromium on Debian 13. Workerd verified version-2 voice rows survive migration, definitive subscription rejection leaves the session usable, and a lost track response fences further negotiation and journals an unresolved allocation for alarm cleanup. The SFU adapter tests verified session inspection after a missing response and force-close requests capped at 64 mids with retry after a partial failure. Chromium verified same-session subscription retry, status changes during an outstanding acknowledgement, terminal status reporting after a socket reconnect and analysis unlock with only a local microphone. Typecheck, lint, format check, build and aggregate tests passed (107 unit, 31 Workerd and 7 Chromium). The repeated development-provider walkthrough confirmed a listen-only browser received real audio over TURN relay with one PeerConnection in each context. Host termination closed both connections and both room pages.

- The second M5 review verification ran on 2026-12-14 on Debian 13 with Node 24.24.0, local Workerd and Chromium. Workerd retained the unresolved cleanup task after an empty inspection and retried an interrupted force-close by its saved mid after Durable Object eviction. Chromium dropped a committed mute acknowledgement and confirmed that the newest microphone setting was applied on the original peer, then repeated the check after a room socket disconnect. It verified the header control and simultaneous microphone, voice and speaking indicators. The development SFU/TURN rerun confirmed relayed audio with listener capture denied, header mute and unmute reflected in the listener’s participant list while voice stayed connected, and both peers closed when the host ended the room. Typecheck, lint, format check, build and aggregate tests passed (107 unit, 31 Workerd integration and 8 Chromium).

## M3 local acceptance — 2026-12-15

Verified on `feat/m3-video-upload` using Node 24.24.0, local Workerd and Chromium 160 on Linux. See [M3 upload validation](OPEN_QUESTIONS.md#m3-upload-validation--2026-12-15) for the provider evidence and open items.

- The FFmpeg WASM worker failed to load from Vite's optimized dependency directory before the change. Chromium fetched the package worker with HTTP 200 after excluding `@ffmpeg/ffmpeg` from dependency optimization. The owner's 234,776,895-byte MKV generated 296 fMP4 segments, an init segment, and WebVTT captions using H.264 and the selected AAC track. The result totaled 209,571,566 bytes. Chromium decoded an output segment at 1280 × 528. The fixture remains local and is excluded from deployable assets.
- An isolated host browser uploaded the same MKV using actual conditional PUTs to Wrangler's local S3 endpoint. A second Chromium context joined during the upload and played 1280 × 528 video from the 67.609-second published prefix using HLS.js and authenticated redirects. A separate authenticated request returned the real WebVTT. The host received exactly one playback start and completed after 590 successful PUTs, including playlist replacements. The final stored playlist was VOD with `ENDLIST` and all 296 segments. Ending the room removed every object under its R2 prefix during the immediate cleanup pass. The loopback harness changed the storage endpoint and allowed it in the test browser. Segmentation, S3 transfer, R2 writes and playback were exercised without media response interception. The room player and synchronization controls are M4 work.
- Automated tests include stream-copy and subtitle fixtures, the size boundary, concurrent upload and playlist ordering, host authorization and succession, completion without an R2 verification read, discard confirmation, and cleanup after eviction. The first playable prefix emits one start event to the room. A lost progress acknowledgement does not cause repeated successful PUTs.
- Development R2 accepted a correctly signed conditional PUT before deleting its ETag and returned HTTP 412 after deletion. The Workerd cleanup fixture verifies a delayed sweep of a late placeholder. A marker that arrives after that sweep remains a physical cleanup limitation.
- The quality gates passed on Node 24.24.0, including 114 unit, 34 Workerd integration and 16 Chromium tests. Probe cleanup regressions cover successful release and preservation of a rejected probe result. The production build retains the static security headers, excludes the local MKV, and uses packaged FFmpeg assets.

## M3 unconditional browser PUT acceptance — 2026-12-15

Verified on `fix/remove-r2-if-match` with Node 24.24.0, local Workerd, and Chromium 160 on Linux.

- Chromium completed the silent MP4 fixture without an `If-Match` request header. Workerd verified that the grant signs only `host`, carries no ETags, and creates no R2 objects.
- A local browser smoke run routed the same fixture's three PUTs to Wrangler's local S3 endpoint using loopback signatures. Init, segment, and final playlist PUTs all returned HTTP 200. The stored playlist ended with `ENDLIST`. After ending the room, all three objects returned HTTP 404.
- Before ADR 0007, the Workerd discard test verified immediate deletion, rejection of further authorization and a new upload, and deletion of simulated late media by the delayed sweep after eviction. The successor test verified retry after a cleanup failure.
- The deployed browser origin, bucket CORS policy and lifecycle expiry backstop remain unverified for the amended upload path.

## M4 local acceptance — 2026-12-15

Verified on `feat/m4-video-playback` with Node 24.24.0, Linux, local Workerd and headed Chromium 160.0.8195.19 under Xvfb. The browser harness used isolated contexts and mocked Turnstile, voice and object storage. A loopback HTTP listener served the actual WASM output after authenticated Worker 307 redirects. The harness bypassed browser CSP for the loopback origin. Production CSP, deployed CORS and cross-device clock skew remain outside this evidence.

- Select the local 234,776,895-byte `output.mkv` with AAC and SubRip. Join a second context during upload. Chromium decoded 1280 × 528 from the 67.609-second prefix and the viewer enabled 274 WebVTT cues. Pause the viewer and let the host advance. The viewer remained at 1.676 seconds while the host reached 6.998. Select Sync with host, then pause globally. Both reported 7.551 seconds. The full-file run covered progressive playback, not a 30-minute watch.
- Repeat with a 95-second stream-copy excerpt. Delay the final playlist PUT by 18 seconds. Seek to 94.01 seconds on the host while paused, then play into the frontier. Both players continued after publication and stopped at 95.386 seconds with the participant list showing ended. The room stayed open. Ten playlist requests were observed across the contexts and no Authorization header reached the storage listener.
- The automated browser fixture forces EVENT then VOD at one URL, checks a new Worker redirect on refresh, joins after end, restarts globally, seeks independently, synchronizes, loads and removes a native text track, handles missing captions and reconnects to a paused host. Local Workerd tests cover authorization, the published duration cap, paused seek, successor adoption, end, replay and discard. The M0 cleanup already removed the prototype playback transport. Strict frame tests reject legacy seek, version fields and caller identity.

## Video presentation follow-up — 2026-12-15

Verified on `fix/video-experience-polish` with local Workerd and headed Chromium 160.0.8195.19 under Xvfb. The walkthrough used a local media fixture, mocked Turnstile and object storage, and an emulated touch context.

- **M3.2–M3.3, UX §3.** Created a room in light and dark themes, joined as a viewer, inspected an invalid file, selected tracks on a valid MKV, and held the storage PUTs to observe the host and viewer waiting cards. The card contains the upload progress before playback and the details stay below the player after playback begins. The discard E2E holds an in-flight upload and verifies the status region and confirmation flow.
- **M4.3 and M4.6–M4.8, UX §3.** Entered fullscreen from the light room, observed pointer reveal and idle hiding, and restored the toolbar with keyboard focus. In a 390 × 844 touch context, tapped the video to play and pause, used subtitles, and exited fullscreen after the idle interval. Checked the player at 320 × 700 and 844 × 390 for horizontal overflow. The Chromium E2E checks the viewport-sized frame, idle hiding, pointer reveal, and click-to-toggle. The component test checks that the waiting message clears on pause.

## M6 local acceptance — 2026-12-15

Verified on `feat/m6-ux-release` using Debian 13, Node 24.24.0 and local Workerd. Typecheck, lint, formatting, the regular build and the named production build passed. `npm test` passed 125 unit, 34 Workerd integration and 20 Chromium tests.

- **M6.1–M6.4.** Open the landing, About, Privacy and Terms directly, then create a room and join it in a second context with a fresh display name. Headed Chrome 157.0.8103.78, Firefox 162.0 and WebKit 27.2 under Xvfb loaded the self-hosted fonts and hydrated the pages. The walkthrough checked the dark desktop layout, light mobile layout, portrait at 390 × 844 and landscape at 844 × 390, keyboard tabs, unread chat, room dates, safe cancel focus, Escape focus restoration and host termination in both contexts. Automated E2E also covered draft retention, host leave and transfer, connection recovery, upload discard, and playback and caption controls.
- **M6.5.** Served the generated production Worker and assets on loopback. All four public pages returned prerendered HTML and the room shell hydrated with `noindex`. The build retained the required headers, packaged FFmpeg WASM and fonts, included font licenses and excluded preview credentials, the visual reference and local video files. Browser Zod validation runs without JavaScript code generation under CSP. Chromium verified that a cross-origin media redirect drops Authorization. Development R2 answered the unconditional PUT preflight with HTTP 204 for `http://localhost:5173` and HTTP 403 for `http://127.0.0.1:5173`. Production CORS and lifecycle expiry remain open.
- **M6.6.** On Chrome and Firefox, the local media fixture uploaded, decoded H.264/AAC through HLS.js and loaded WebVTT cues. No Authorization reached the loopback storage listener. The media harness bypassed CSP for that substitute origin. On Linux WebKit, the small-file FFmpeg inspection failed with `TypeError: Load failed` even with that harness. Edge, real Safari, physical mobile devices and codec coverage across the release browser matrix remain open.
- **M6.6.** Chrome inspected and segmented a 1,882,271,638-byte MKV with H.264, AAC and embedded SubRip using packaged WASM. The fixture observed the first PUT, then the room entered discard cleanup and was terminated. This exercised near-limit processing and upload initiation. Full-size transfer and deployed bucket cleanup remain open. Workerd verified immediate deletion, cleanup retry and a late-write sweep after eviction.
- **M6.6.** In a separate manual run using development Cloudflare SFU and TURN, a listen-only Chrome context received audio over a forced TURN relay from a synthetic microphone. Muting appeared in the listener’s participant list, and ending the room closed both peer connections. The harness used loopback admission with mock Turnstile. Production provider interoperability, real Turnstile admission and physical microphone acceptance remain open.
- **M6.7–M6.8.** Reviewed [README provisioning and cost documentation](../../README.md) against [infrastructure requirements](../engineering/INFRASTRUCTURE.md) and Cloudflare’s published quotas. Release conformance remains open for OQ-01, OQ-02, OQ-08 and OQ-13 where deployed or device evidence is still required. The owner’s release sign-off is pending.

## M6 room layout reference check — 2026-12-15

On `fix/room-ui-reference`, headed Chromium 160.0.8195.19 under Xvfb rendered a live local Workerd room with host and viewer contexts and a decoded upload from the local media fixture. Compared the active room against `public/streamlocal.html#room` at 1280 × 800, 390 × 844 and 844 × 390. The desktop workspace measured a 340 px sidebar, a 20 px column gap and a 672 px sidebar height. Both mobile viewports kept a 420 px tabbed sidebar below the player and fit without horizontal overflow. The walkthrough exercised keyboard tabs and a light theme switch. The browser regression asserts the desktop gutter, column gap and sidebar size and checks mobile sizing, unread count and draft retention across rotation. The room layout and mobile tabs rows remain Conforms.

- The room toolbar follow-up removes the information popover and shows its timestamps below the media area. Headed Chromium verified the icon theme control, both waiting palettes, identical Leave and End dialog geometry, Cancel focus and Escape restoration at 1280 × 800, 390 × 844 and 844 × 390. Lifecycle and voice regressions cover role and connection labels, the theme control, and the distinction between microphone action and participant state. The room layout, confirmation and accessibility rows remain Conforms.

## Room error feedback verification — 2026-12-17

On `fix/room-error-handling` with Node 24.24.0 on Linux, local Workerd and Chromium 22 end-to-end tests passed, alongside 143 unit tests, 34 Workerd integration tests, type checking, linting, the production build and the formatting check.

- Connection handling now logs initial open failures, socket errors, close codes and invalid frames without tokens or raw payloads, surfaces uncorrelated server errors as toasts, stops retrying explicit policy closes, and distinguishes initial connection failure, lost connection and restored connection notices. The persistent `Connection lost. Reconnecting…` banner remains the exact recovery indicator.
- The local row shows the participant as `Reconnecting` while their own socket is offline, and host playback controls pause with an inline explanation. A buffering timeout exposes the existing retry overlay; fullscreen failures show a safe toast and log the DOM exception name.
- Microphone denial, missing device, device-in-use and disconnected-track failures keep listening active and display an actionable inline listen-only notice plus a toast. The new Chromium case has a denied-microphone host create a room before another participant publishes and verifies the host still sends `voice.subscribe` and `voice.renegotiate`, displays the publishing participant as unmuted and connected, and never sends `voice.publish`.
- Upload failures retain the server `ErrorCode` message, discard failures surface the mapped error, and video inspection/upload failures log only sanitized names or codes.

## M6 public theme control check — 2026-12-15

On `fix/public-theme-button`, headed Chromium 160.0.8195.19 on Debian 13 checked the built landing page at 1280 × 800, 390 × 844 and 844 × 390. Tab focused the icon button with a visible outline, Space selected light, and Enter cycled through dark and back to system. The page fit each viewport without horizontal overflow. Chromium E2E also verified the accessible control on all four public routes, preference retention after navigation and reload, and isolation across browser contexts. The public rendering, theme and accessibility rows remain Conforms.

## M0.3 deployment configuration verification — 2026-12-15

On Linux with Node 24.24.0, type checking, lint, formatting, the default and named production builds, 124 unit tests, 34 local Workerd integration tests and 20 Chromium tests passed. The production artifacts contain the production `MEDIA` binding and signer bucket, and the prerendered About page shows the configured capacity of 20. The browser bundle excludes the signer bucket. The workspace build contained neither local dotenv files nor local credential values. A local Vite/Workerd smoke check with conflicting shell and dotenv capacities rendered the Wrangler value of 20 in Chromium and validated a malformed admission with a fixture JWT before reaching Turnstile. Production providers and deployment were outside this slice.

## M6 public content and room guidance check — 2026-12-18

On `feat/accessibility-public-content` with Node 24.24.0 on Linux, local Workerd and local Chromium, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build` and `npm test` passed: 152 unit tests, 34 Workerd integration tests and 22 Chromium end-to-end tests. Component and browser tests cover the expanded About, Privacy and Terms copy, the lossless local-video pitch across landing, admission and the empty player card, voice failure fallback and blocked-audio instructions, chat composer descriptions and invalid state, slider value text and keyboard shortcut help.

- The public pages now describe local FFmpeg stream-copy preparation, configured participant, upload and lifetime limits, HLS.js codec dependence, accountless per-tab session admission credentials (amended 2026-12-18 from memory-only wording), the `streamlocal.theme` preference, Cloudflare processing, delayed media deletion and acceptable-use and content terms. Landing, admission, footer copy, page titles and descriptions, and theme-color metadata now lead with lossless local video streaming without changing tested headings or room layout geometry.
- The empty player card now explains its purpose for hosts and guests and original-quality stream-copy behavior. Room lifecycle, voice failure fallback, blocked audio recovery, chat Enter and Shift+Enter behavior, and readable keyboard and slider help remain in place, while duplicate playback guidance below the video stage was removed. Existing room layout, mobile tabs, focus and status checks remain unchanged.
- The public rendering, room layout, subsystem feedback and accessibility rows remain Conforms. No new manual provider or device acceptance was performed; release checks for OQ-01, OQ-02, OQ-08 and OQ-13 remain open.

## Session persistence and automatic rejoin acceptance — 2026-12-18

On `feat/accessibility-public-content` with Node 24.24.0 on Linux, local Workerd and local Chromium, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build` and `npm test` passed: 173 unit tests, 35 Workerd integration tests and 22 Chromium end-to-end tests. The production build and prerender completed.

- Unit tests cover validated per-room admission persistence in `sessionStorage`, restore across identity instances, malformed/mismatched/expired record disposal, blocked read/write/remove fallbacks to page memory, membership request Bearer/no-store semantics and schema/error mapping, and room-entry revalidation outcomes including definitive rejection, mismatched response, unavailable room, transient failure, unexpected rejection and abort on unmount.
- Workerd integration tests cover read-only `GET /api/rooms/:roomId/membership` with matching 200 no-store, invalid/expired JWT 401, departed/missing participant 403, missing/closed room 404 `ROOM_UNAVAILABLE`, explicit leave revocation, deterministic grace boundary acceptance/rejection and unchanged participant rows.
- Chromium E2E covers host reload preserving host role and controls without POST admission, a joined viewer reloading and automatically rejoining as the same participant without another join POST, per-tab sessionStorage isolation and absence of admission in localStorage or cookies, stale-token fallback clearing storage with the explanatory join notice, and explicit leave/room closure clearing stored identity.
- The identity/admission, realtime reconnect and no-polling conformance rows above are updated to match the owner-approved amendment. No production provider or deployment acceptance was performed.

## Client backlog verification — 2026-12-19

On `fix/toast-type-colors` with Node 24.24.0 on Linux, local Workerd and local Chromium, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build` and `npm test` passed: 178 unit tests, 35 Workerd integration tests and 22 Chromium end-to-end tests. The production build and prerender completed.

- Toast types use distinct success, warning, error and info colours. Landing, About, Privacy and Terms copy is rewritten; About covers motivation and Yusuf (`github.com/yusuf-9`). The public header links to the repository. The footer credits Yusuf.
- Admission and invitation errors remain inline and use the danger colour. Compact room tabs list Participants first and select it by default. Touch playback hides idle player controls inline as well as in fullscreen.
- Participant rows show Publishing until the local microphone is published and Subscribing until remote audio is attached. Chromium voice fixtures now deliver the remote track so a completed subscription can show Voice connected.
- No headed manual walkthrough or production provider check was performed in this slice.

## Client refactor slice 5 review — 2026-12-19

Reviewed M5.2–M5.7 on Debian 13 with Node 24.24.0, local Workerd and Chromium using mocked providers. Traced publication events through RoomSession and the room store to VoiceConnection and checked that terminal views release the connection.

- Four regression cases failed before the fixes and passed afterward. Room exit cancels ICE gathering, prevents a late publish answer from restarting analysis, suppresses subscription retries after disposal and prevents stale calls from acquiring a microphone.
- Chromium verified listen-only entry, later capture, mute retention across peer replacement, recovery from a lost acknowledgement and subscription to a later publication. Workerd covered room-scoped signaling and provider cleanup.
- Manual follow-up with two browsers and development SFU/TURN remains pending. Deny microphone access in one browser, confirm reception, enable capture, mute, reconnect and end the room. Check both peers close and both microphones release. The owner resolved OQ-18 by confirming the existing microphone processing settings.

## Client refactor slice 6 verification — 2026-12-19

Reviewed M1.1–M1.3 and M6.1–M6.4 on Debian 13 with Node 24.24.0. The existing admission, refresh, public page, responsive layout and confirmation rows retain their status.

- AdmissionService owns challenge sequencing, HTTP deadlines, cancellation and stored-session revalidation. React owns the widget container, form state and route presentation. The room, chat, playback, upload and voice hooks continue to forward workflow commands to scoped services.
- Regression tests cover cancellation before challenge completion, immediate retry, dependency replacement, sanitized errors and superseded membership checks. Membership requests use the existing 15-second admission deadline. Timeout preserves the stored admission for authenticated socket recovery.
- `npm test` passed 309 unit, 35 local Workerd integration and 22 Chromium tests using mocked providers. Cases include creation, joining, automatic rejoin, public hydration, reduced motion, mobile tabs, host confirmation and discard cancellation. Typecheck, lint and the production build passed.
- After review, `npm run test:unit` passed all 310 tests. A deferred HTTP 201 exercised AdmissionService, RoomsApi, FetchAdapter and tab identity together. An active request persisted the admission across identity instances. Cancelling after POST dispatch prevented both memory and storage writes. In a temporary copy omitting the RoomsApi abort check, only the cancelled case failed, with one stored record.
- Manually inspected generated HTML for the landing form, About, Privacy and Terms headings and the room shell. Responsive checks used Chromium emulation. No physical device or live provider walkthrough was performed.

## Client refactor slice 7 focused checks — 2026-12-19

On Debian 13 with Node 24.24.0, `npm run test:unit -- src/modules/room src/modules/theme src/app/components` passed 184 tests in 27 files. Scoped lint passed. Existing chat, responsive layout and theme rows retain their status.

- Compact tabs retain unread messages when Participants is reselected, reset to Participants after rotation and clear the count when Chat opens. Scrolling away and receiving multiple messages preserves the reading position until the reader jumps to the newest message.
- In jsdom, hydration kept the public markup consistent and applied the saved theme directly. Blocked storage and document access kept the selection usable in memory. These focused checks did not use physical devices or live providers.

## Client refactor slices 7 and 8 release checks — 2026-12-19

On Debian 13 with Node 24.24.0, the browser entry mounts or hydrates the application tree. The app composition creates shared browser services once. Tests verified admission persistence, the memory fallback when session storage is blocked, sanitized diagnostics and timer cancellation. Existing conformance statuses remain unchanged.

- Typecheck, lint, formatting and the production build passed. Manual inspection confirmed the four public HTML titles, room shell and generated production Worker, Room, assets and media bindings.
- The full rerun passed 317 unit, 35 local Workerd integration and 22 Chromium tests. The first browser run timed out waiting for the second playlist redirect in the local media test. The unchanged test passed on rerun. The cause remains unconfirmed.
- Chromium covered public hydration, room recovery, responsive chat, playback, upload and voice with mocked providers. No physical device or live media walkthrough was performed.

## Server refactor slice 1 — 2026-12-19

M1.4–M1.9 and M2.1–M2.4 retain their status. Manual inspection of RoomCommands confirmed membership checks before parsing, acknowledgement before leave closure and separate termination scheduling. Workerd covered replacement, duplicate chat, failed writes and uncorrelated position errors.

On Debian 13 with Node 24.24.0, typecheck, lint, build and formatting passed. The full suite passed 317 unit, 37 local Workerd and 22 Chromium tests with mocked providers.

## Server refactor slice 2 — 2026-12-19

M1.4–M1.9 and M4.2–M4.5 retain their status. Manual review traced report removal after commit for both leave and grace expiry. Before the fix, aborting successor adoption preserved SQLite state but lost a transient report. Workerd now verifies rollback, adoption at 12 seconds for a buffering successor, fallback to 7 seconds after eviction and unchanged alarms on membership GET.

On Debian 13 with Node 24.24.0, typecheck, lint, build and formatting passed alongside 317 unit, 39 local Workerd and 22 Chromium tests with mocked providers.

## Server refactor slice 3 — 2026-12-19

M3.4–M3.10 and M4.3 retain their status. Manual inspection confirmed the sweep deadline commits before signing and manifests stay transient. A deferred Workerd signer exposed a missing owner check. Tests now deny stale grants after owner or host changes, replacement, expiry, discard and termination and cover signing failure and retry.

On Debian 13 with Node 24.24.0, typecheck, lint, build and formatting passed. The first browser run timed out awaiting a second playlist redirect, as observed in the client release checks. An unchanged full rerun passed 317 unit, 47 local Workerd and 22 Chromium tests with mocked providers. The timeout cause remains unconfirmed.

## Server refactor slice 4 — 2026-12-19

M1.7–M1.8, M3.8 and M5.3 retain their status. Manual review confirmed one lifecycle alarm owner and discard notification after commit. A SQLite trigger reproduced a failed journal update after external deletion. Workerd checked retry after five seconds, eviction, delayed deletion, no early purge, safe diagnostics for unexpected thrown values and distinct outcomes for missing sessions and empty SFU inspections.

On Debian 13 with Node 24.24.0, typecheck, lint, build and formatting passed alongside 317 unit, 51 local Workerd and 22 Chromium tests with mocked providers.

## Server refactor slice 5 — 2026-12-19

M5.2–M5.7 retain their status. Manual review traced guard release through finally and matching by session and track before cleanup. Deferred Workerd responses reproduced stale membership writes, lost allocation outcomes and negotiation on an abandoned session. Tests now verify replacement before further negotiation, definitive rejection, uncertain allocation recovery, publisher retirement during subscription and private TURN replies.

On Debian 13 with Node 24.24.0, typecheck, lint, build and formatting passed. The initial run encountered the same second playlist redirect timeout as slice 3. Both subsequent full runs passed 317 unit, 63 local Workerd and 22 Chromium tests with mocked providers.

## Server refactor slice 6 — 2026-12-19

M1.1–M1.4, M3.9 and M6.5 retain their status. Manual review traced the shared route list, separate socket and Bearer parsing and second media authorization. Deferred signing reproduced expired redirects and expired admission responses. Tests verify denial at the deadline without a second admission or challenge, revocation, private no-store redirects and HTTP 413 despite reader cancellation failure.

On Debian 13 with Node 24.24.0, typecheck, lint, build and formatting passed alongside 320 unit, 66 local Workerd and 22 Chromium tests with mocked providers.

## Server refactor slice 7 — 2026-12-19

M0 and M6.5–M6.8 retain their status. Compared with `de143cd`, the Room entry points, 20 client commands, API and room paths, shared contracts, SQLite schema, Worker bindings and dependencies are unchanged. Manual inspection found no test entry in production. Workerd verified missing API and provider configuration, deterministic construction, eviction, read-only missing rooms and migration coverage.

On Debian 13 with Node 24.24.0, typecheck, lint, build and formatting passed alongside 320 unit, 70 local Workerd and 22 Chromium tests. Providers were mocked. These checks do not establish live SFU, TURN or R2 interoperability.

## OQ-19 client error reporting — 2026-12-20

Debian 13, Node 24.24.0, local workerd D1 and Playwright Chromium. The full suite passed with 323 unit tests, 72 integration tests and 23 browser tests. Tests covered duplicate IDs, the 30-day threshold, rejected bodies, D1 failure, offline reporting and matching UI and request IDs for admission, fatal HLS and microphone errors.

Manual acceptance used the local browser fixture database. Look up the duplicate-name rejection and forced playlist 403 by UUID using the README query. Verified NAME_TAKEN and a fatal manifestLoadError with nested response code 403. The HLS JSON excluded the media URL, authorization and private response text. Separately verified the table and receipt-time index exist in each remote D1 database. Real iOS playback, deployed reporting and scheduled execution remain unverified.

## M5.6 voice recovery verification — 2026-12-20

The bounded recovery and manual retry row (VOICE §128) remains Conforms. Unit tests held ICE gathering and initial connection open for 30 seconds each on one peer. An individual candidate error did not restart gathering. ICE failure and peer failure each released the pending wait and triggered one replacement after the configured delay.

In a local Chromium 160 loopback check on Linux with Node 24.24.0, hold the reported gathering state at `gathering` for 13.5 seconds after setting the local offer. Confirm one TURN request and one connect request. Release the hold and dispatch the gathering state change. The original peer published once and reached `connected`. This check used simulated microphone input, local signaling and a second browser PeerConnection. It did not exercise live Cloudflare SFU or TURN.

## M5.2 and M5.6 voice diagnostics — 2026-12-20

The room WebSocket signaling and bounded recovery rows remain Conforms. Local Workerd WebSocket tests verified distinct `UNAVAILABLE` explanations for missing sessions, pending allocations and rate limits. They checked UUID correlation, omission of arbitrary request IDs from logs and safe handling of unexpected thrown values. The stable error codes and retry rules are unchanged.

Manual check on Linux with Node 24.24.0. Pass a simulated HTTP 406 with `invalid_session_description` and a private description through the SFU publication adapter and voice reporter. The diagnostic included the UUID, command, duration, status and recognized provider code. The display message explained that the audio connection details were rejected. Neither output included the private description. Live provider failures were not reproduced.

## M5.6 SFU deadline verification — 2026-12-20

The bounded recovery and manual retry row remains Conforms. The SFU adapter test advanced a simulated publication by eight seconds and verified one request without an abort signal. Existing timeout classification tests still pass.

Manual check on Linux with Node 24.24.0. Inject a local SFU fetch fixture that waits 6.5 seconds with the supplied request signal before returning a valid publication answer. The adapter accepted the answer after 6,534 ms. No live Cloudflare provider was contacted.

## M5.3–M5.4 deferred SFU session creation — 2026-12-20

The single-session and listen-only rows remain Conforms. Unit tests verify no SFU session during initial offer gathering, a single connect immediately before publish, and one session across subscription and later microphone capture while permission is pending or denied. A failed initial gathering attempt replaces the peer without allocating a session.

Manual check on Linux, Node 24.24.0 and Chromium 160 with synthetic audio and a local WebRTC receiver. Hold the reported ICE gathering state for two seconds after setting the offer. Only the TURN request was sent. Release gathering and dispatch the state change. One voice.connect followed by voice.publish established the connection. This supersedes the earlier M5.6 message order. Live SFU timing and the cause of production HTTP 410 responses remain unverified.

## M5.3–M5.4 subscription priority — 2026-12-20

Single-session publication and subscription remain Conforms. Unit tests verified subscription priority for a snapshot and for a publication arriving during ICE gathering. They checked one TURN request, one SFU session, preserved mute and capture, ignored stale ICE completion and serialization after a submitted publication.

Manual check on Linux with Node 24.24.0 and Chromium 160. Use synthetic audio and a second local WebRTC endpoint. Hold the initial microphone offer in gathering and announce a remote publication. The initial peer closed before the replacement connected. The client sent one voice.connect, then voice.subscribe and voice.renegotiate before voice.publish. The remote audio track was attached and the replacement peer had a live microphone sender. No live provider was contacted.

## M5.2–M5.6 independent voice streams — 2026-12-20

- Manual local check on Linux with Node 24.24.0 and Chromium 160.0.8195.19. Run the bundled VoiceConnection against local WebRTC peers with synthetic audio and local signaling. Start one microphone and two remote publications, inspect connection states and RTP packet counters, remove the first publication, then dispose. All three connections reached connected with mid 0. After removal only the first receiver closed. The other inbound and outbound counters both advanced from 65 to 91 packets. Disposal closed all three.
- Three isolated Chromium participants with simulated WebRTC verified one publisher and two receivers each and independent receiver recovery. Unit coverage exercised nineteen simultaneous subscriptions with bounded signaling. Local Workerd covered session isolation, schema migration, late removal and rejection of a duplicate answer after a lost response and eviction.
- Live Cloudflare relay usage, physical mobile devices and full-room device capacity remain unverified for this topology.

## M5 adaptive ICE gathering — 2026-12-20

The per-stream and bounded recovery rows remain Conforms (VOICE §§125–128). Fake-clock tests exercised each single path at 1,500 ms, both paths before the soft limit, a late relay, host-only fallback at 10 seconds, empty SDP, a slow connection after submission and disposal.

Manual local check on Linux, Node 24.24.0, Chromium 160.0.8195.19. Run the bundled voice client against three local WebRTC peers with synthetic audio. Hold the reported gathering state open and expose a synthetic server-reflexive candidate alongside real host candidates. Remove the synthetic candidate before delivering SDP to the local peers. The offer and both answers each recorded 1,500 ms of gathering wait. All three connected and exchanged packets. Removing one receiver preserved audio on the other two peers. An unmodified local WebRTC run also connected all three. Live TURN and restrictive network timing remain unverified.

## M5.2–M5.6 voice media sessions — 2026-12-20

- Local Workerd with mocked providers verified that a late joiner's snapshot withholds the pending publication ID and the room rejects premature subscriptions. Three participants produced three publishing and six receiving rows. Closing one publication removed only its row and its two receivers. The version 6 migration preserved cleanup locators for known and unresolved tracks.
- Chromium, one Playwright worker, simulated peer transports and isolated contexts. Hold the first publisher after it applies the answer, join two other speakers and release the publisher. The listeners waited for readiness. With one receiver held after track attachment, one viewer saw Subscribing and the other saw Voice connected for the same speaker. All five voice scenarios passed.
- Manual loopback check on Linux with Node 24.24.0 and Chromium 160.0.8195.19. Bundle VoiceConnection, use synthetic audio and connect a publishing and receiving peer to two real local WebRTC endpoints with in-memory signaling. Inspect connectionState when each connected command is sent, then check inbound RTP stats on the receiving endpoints. Both reports observed connected. The local endpoints recorded 28 packets sent by the app and 27 received by it. This check excludes live Cloudflare SFU, TURN and physical devices.
- Release checks passed on Node 24.24.0. Typecheck, lint, formatting and build succeeded. The unchanged full rerun passed 363 unit, 78 integration and 25 serial Chromium tests. The first run and isolated retry timed out awaiting the second playlist redirect in the existing video test. The cause remains unconfirmed.

## M0.5, M1.1, M1.4 and OQ-19 error feedback — 2026-12-20

The subsystem feedback and sanitized reporting rows remain Conforms. The HTTP and WebSocket envelopes and recovery codes are unchanged. Local tests covered failed admission stages, rejected room commands, media processing and voice recovery. The browser suite passed all 26 tests with one worker, including the playlist refresh assertion that timed out on the first run. Older persisted browser test fixtures contained conflicting version 5 voice schemas and produced background alarm errors. The fixtures were preserved separately for investigation.

Manual check on Debian 13, Node 24.24.0 and Chromium 160.0.8195.19 with intercepted requests and a mock widget. Submit the same join form four times. A widget timeout sent no join request. A simulated 503 verification timeout named verification in the alert. A failed fetch identified connectivity. An unknown server message produced a room entry explanation without exposing the supplied text. This check does not establish the cause of a historical production failure.

### Player overlays — 2026-12-20

M4.3, M4.6, M4.8 and M6.3 retain their status. The local Chromium playback
fixture with two participants reproduced a 122.5 CSS pixel gap below the
picture at 360 × 800 before the fix. It now checks the picture against the
player bounds, cue clearance above the timeline, and a fixed picture while
the toolbar fades in 844 × 390 fullscreen. The separate touch fixture verifies
idle hiding and tap reveal inline and in fullscreen.

Manual screenshot review on Linux, Playwright Chromium, Node 24.24.0, using
the local tracks.mkv fixture and simulated viewports. Seek into the first cue,
enable subtitles, rotate to landscape fullscreen and let the toolbar fade.
The portrait toolbar fit on one line. The Hello cue moved down while the
picture and side bars stayed fixed. Physical phones were not exercised.

## Independent video cleanup — 2026-12-21

M3.8, M4 playback and M6.4 retain their status under [ADR 0007](../adr/0007-independent-video-cleanup.md). On Linux with Node 24.24.0 and local Workerd, the replacement regression failed before implementation and passed after the active slot was separated from storage cleanup. In Chromium with one Playwright worker, the host backed out of the confirmation dialog, confirmed discard on the next attempt and started a second upload while storage requests were held.

Manual acceptance steps for a host and viewer on the same local build are to start playback from a partial upload, confirm discard, check that both players reset, and upload a replacement. Check that playback continues after the former video's sweep. These two-person steps remain unverified manually. See OQ-02 for the production storage limitation.

Focused checks ran serially with one worker. Vitest passed 245 room, contract and Worker unit tests and 50 lifecycle, persistence and runtime integration tests. The latter exercised schema 7 migration with active and discarded uploads, unique active ownership, staggered sweeps, late writes, stale commands, media access and room termination. The focused Chromium discard test passed. Typecheck and lint passed.

### Production Realtime provisioning — 2026-12-21

On Debian Linux with Terraform 1.15.8 and Cloudflare provider 5.30.0, verified that the production app and key matched the local IDs before replacement. The replacement SFU session and short-lived TURN credential requests each returned HTTP 201. Wrangler updated four production Worker secrets. Both development IDs remained unchanged. A subsequent targeted plan reported no voice changes. This checks provider authentication only. Live two-browser audio acceptance remains separate.

### Environment sync — 2026-12-22

On Debian Linux, compared both Cloudflare state snapshots in memory with the local application configuration. The helper produced no value changes for either environment, and the public Wrangler bindings matched. Both plans showed no resource additions or deletions. The 12 Node helper checks and six mocked Terraform plans passed. The optional creation of a new bucket-scoped account token was tested only with the mock provider. No live token was created or rotated.
