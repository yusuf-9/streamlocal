# Conformance matrix

Status: initial baseline recorded 2026-12-14. This is the live definition of “matching the docs”. It contains only verified observations, not assumptions.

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

| Issue                                                                                                                     | Resolution                                                                       | Status   |
| ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------- |
| Generic client/server playbooks recommend monorepo, ORM, brokers, CI, health endpoints, response envelopes                | Non-binding reference only, per `CODING_GUIDELINES.md` §“Scope of this revision” | Proposed |
| `ARCHITECTURE.md` says `src/client`, `src/server`, `src/shared`; `CODING_GUIDELINES.md` says preserve the existing layout | Keep `src/` + `worker/`; record the deviation                                    | Proposed |
| `TESTING.md` requires GitHub Actions; `INFRASTRUCTURE.md` and `DECISIONS.md` remove CI                                    | No CI/CD; local hooks and manual deployment                                      | Resolved |
| `VIDEO.md` mentions native HLS fallback; `SECURITY.md` says HLS.js only                                                   | HLS.js only                                                                      | Resolved |
| `DATA.md` requires R2 verification; `VIDEO.md` trust client completion                                                    | Trust authorized client completion; no listing/HEAD verification                 | Resolved |
| `CONTRACTS.md` has stale standalone creation wording                                                                      | `POST /api/rooms/create-and-join`                                                | Resolved |
| `TASKS.md` and `AGENTS.md` were referenced but absent                                                                     | Reconstructed on 2026-12-14, pending owner review                                | Proposed |

## Baseline verification

| Check                               | Result                                           |
| ----------------------------------- | ------------------------------------------------ |
| `npm test`                          | 101 unit tests pass; all encode legacy behaviour |
| Integration test layer              | Missing (`tests/integration/` absent)            |
| E2E test layer                      | Missing (`tests/e2e/` and Playwright absent)     |
| Production build                    | Not re-run for this audit                        |
| Local Durable Object/R2 integration | Not verified                                     |
| Browser/provider interoperability   | Not verified                                     |

---

## Foundation

| Requirement                                                                                                            | Source                     | Current                                                      | Target | Evidence required                 |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------ | ------ | --------------------------------- |
| Single repository, package and Worker deployment                                                                       | ARCHITECTURE §2            | Conforms                                                     | M0     | Build/deploy inspection           |
| Client/server code cannot import each other; shared runtime-independent contracts                                      | ARCHITECTURE §2, CODING §6 | Partial                                                      | M0     | ESLint boundary check             |
| Approved stack: React, Vite, React Router declarative, Zustand, Zod, Tailwind, shadcn/ui, Lucide, Sonner, native fetch | CODING §2                  | Legacy: axios, plain CSS, no Tailwind/shadcn/Lucide          | M0     | Dependency audit; component tests |
| Shared Zod contracts are the source of truth and validate both sides                                                   | CONTRACTS §107             | Legacy: split REST/WS schemas, flat envelope                 | M0     | Contract tests                    |
| Versioned transactional migrations; read-only lookup without schema                                                    | DATA §86                   | Legacy: `CREATE TABLE IF NOT EXISTS` on every construction   | M0     | Repository/migration tests        |
| Normalized SQLite tables and constraints                                                                               | DATA §87–95                | Legacy: `room_data` + `room_records` JSON blobs              | M0     | Schema tests                      |
| Configuration names and defaults per `INFRASTRUCTURE.md`                                                               | INFRASTRUCTURE             | Legacy: different names, 12-participant cap, chat rate limit | M0     | Config tests                      |
| No chat rate limiting                                                                                                  | PRD §9, DECISIONS          | Legacy: 5/10s                                                | M2     | Test proves no 429 path           |
| Public pages prerendered; room route client-rendered                                                                   | ARCHITECTURE §1, UX §1     | Missing                                                      | M0/M6  | Build output inspection           |
| Routes `/`, `/about`, `/privacy`, `/terms`, `/room/:roomId`                                                            | UX §1                      | Legacy: `/` and `/rooms/:roomId` only                        | M0     | Router/E2E tests                  |
| Light/dark theme, system default, theme-only localStorage exception                                                    | UX §7                      | Missing                                                      | M6     | Component/E2E tests               |
| Test harness: Vitest unit/integration, Playwright E2E                                                                  | TESTING §1                 | Legacy: unit only                                            | M0     | Scripts and test runs             |

## Identity and admission

| Requirement                                                                      | Source                        | Current                                                                        | Target | Evidence required                    |
| -------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------ | ------ | ------------------------------------ |
| JWT in memory only; no localStorage/sessionStorage                               | SECURITY §134, PRD §2         | Legacy: `sessionStorage`                                                       | M0     | Storage inspection test              |
| Refresh/new tab requires new admission                                           | PRD §2, DECISIONS 43–44       | Legacy: refresh restores, departed record revives                              | M1     | E2E refresh/new-tab tests            |
| HS256, deployment secret ≥256 bits                                               | SECURITY §134                 | Partial: HS256; secret validated ≥32 chars                                     | M0     | Auth tests                           |
| Claims `sub`, `roomId`, `iat`, `exp`, `iss`, `aud`; expiry = room expiry         | SECURITY §134                 | Legacy: `type`, `roomId`, `participantId`, `sub`, `iat`, `exp`; no `iss`/`aud` | M0     | Token claim tests                    |
| WS auth via `room-v1` + JWT subprotocols; negotiate only `room-v1`               | SECURITY §135                 | Legacy: `?access_token=` query parameter                                       | M0/M1  | Upgrade tests                        |
| Media auth via Authorization Bearer; no JWT query parameters                     | SECURITY §136                 | Partial: HLS uses Bearer; captions/socket use query token                      | M0/M3  | Network/URL tests                    |
| Create-and-join endpoint only; no standalone creation                            | DECISIONS 96–97, 141          | Legacy: `POST /api/rooms` then `GET`                                           | M1     | Route inventory and integration test |
| Admission returns `{roomId, createdAt, expiresAt, participantId, token, isHost}` | CONTRACTS                     | Legacy: different shape                                                        | M1     | Contract test                        |
| Names 1–30 code points, trimmed, Unicode, case-insensitively unique              | PRD §2, DATA §87              | Legacy: 40 chars, auto-suffix rename                                           | M1     | Unicode/concurrency tests            |
| Name conflict returns `NAME_TAKEN`                                               | CONTRACTS errors              | Legacy: never fails; appends suffix                                            | M1     | Integration test                     |
| Capacity default 20 including disconnected participants                          | INFRASTRUCTURE, DECISIONS 152 | Legacy: hard max 12                                                            | M0/M1  | Config and capacity tests            |
| Turnstile once per admission; create verifies once                               | SECURITY §141                 | Conforms                                                                       | M1     | Integration test                     |

## Room lifecycle and host

| Requirement                                                              | Source                    | Current                                         | Target | Evidence required             |
| ------------------------------------------------------------------------ | ------------------------- | ----------------------------------------------- | ------ | ----------------------------- |
| `ACTIVE → TERMINATING → TERMINATED`                                      | DOMAIN §2                 | Legacy: `active → expired`                      | M1     | State-transition tests        |
| 24-hour expiry from creation, including empty rooms                      | DOMAIN §2, PRD §3         | Conforms (86400s)                               | M1     | Clock-driven test             |
| Host termination with confirmation                                       | DOMAIN §2, UX §6          | Missing                                         | M1     | E2E test                      |
| Disconnect retains host for 120s; timely reconnect preserves             | DOMAIN §4                 | Partial                                         | M1     | Grace/reconnect tests         |
| Explicit leave or grace expiry transfers to oldest connected participant | DOMAIN §4                 | Legacy: oldest record, may include disconnected | M1     | Multi-browser E2E             |
| Vacant host becomes host on next connection                              | DOMAIN §4                 | Partial                                         | M1     | Integration test              |
| Explicit leave irreversible; old credentials cannot restore              | DOMAIN §3, PRD §3         | Legacy: 30s revival via departed record         | M1     | E2E token-reuse test          |
| Join/leave/host changes produce transient system alerts                  | DOMAIN §9, UX §6          | Missing                                         | M1     | E2E toast test                |
| Cleanup persisted, retryable, idempotent; no access while terminating    | ARCHITECTURE §8, DATA §94 | Legacy: fire-and-forget deletes                 | M1     | Alarm/retry tests             |
| Cleanup ends with `storage.deleteAll()` and no alarm                     | DATA §86, OQ-09           | Missing                                         | M1     | Post-purge storage inspection |
| Room IDs never reused                                                    | DOMAIN §2                 | Conforms (UUID v4)                              | M1     | Code review                   |

## Realtime protocol

| Requirement                                                                    | Source                         | Current                                             | Target   | Evidence required      |
| ------------------------------------------------------------------------------ | ------------------------------ | --------------------------------------------------- | -------- | ---------------------- |
| Envelope `{type, requestId, payload}`; acks correlate request IDs              | CONTRACTS §98                  | Legacy: flat `{version, type, ...}`                 | M0/M1    | Contract tests         |
| `domain.action` naming                                                         | CONTRACTS §98                  | Legacy: `domain:action`                             | M0       | Contract inventory     |
| First frame is full snapshot                                                   | CONTRACTS §100                 | Legacy: partial snapshot; chat via REST             | M1       | E2E first-frame test   |
| Snapshot includes messages, playback, participant playbacks and voice sessions | CONTRACTS §100                 | Legacy: room, participants, video only              | M1/M2/M5 | Snapshot schema tests  |
| Reconnect once per second within grace using same JWT                          | CONTRACTS §106                 | Legacy: exponential backoff up to 10s; renews token | M1       | Timing/E2E test        |
| Request timeout from config; pending requests rejected on disconnect           | CONTRACTS §106, INFRASTRUCTURE | Missing `WS_REQUEST_TIMEOUT_MS`                     | M0/M1    | Timeout tests          |
| No polling of authoritative state                                              | ARCHITECTURE §5                | Legacy: `GET /api/rooms/:id`, `/session/renew`      | M1       | Route inventory        |
| Malformed messages get structured errors without closing                       | CONTRACTS §106                 | Conforms                                            | M1       | Protocol tests         |
| Connection loss banner; no silent teardown of media/voice                      | UX §6, ARCHITECTURE §9         | Partial                                             | M1       | E2E network simulation |

## Chat

| Requirement                                                     | Source                        | Current                                              | Target | Evidence required          |
| --------------------------------------------------------------- | ----------------------------- | ---------------------------------------------------- | ------ | -------------------------- |
| `chat.send` / `chat.sent` / `chat.message` over WS              | CONTRACTS §102                | Legacy: `chat:send`/`chat:ack`; history REST         | M2     | Contract/integration tests |
| Persist before ack; ack sender; broadcast others                | CONTRACTS §102                | Partial                                              | M2     | Integration test           |
| Idempotency by `(participantId, clientMessageId)`               | DATA §88                      | Missing: ID not persisted                            | M2     | Duplicate retry test       |
| Full room-lifetime history in snapshot                          | PRD §8, CONTRACTS §100        | Legacy: paginated REST, 500 cap                      | M2     | Snapshot test              |
| Max 2,000 characters                                            | INFRASTRUCTURE, DECISIONS 152 | Legacy: 4,000 accepted                               | M2     | Boundary tests             |
| No rate limiting                                                | PRD §9                        | Legacy: 5/10s                                        | M2     | No-429 test                |
| PENDING/SENT/FAILED, reconnect reconciliation, idempotent retry | DOMAIN §9, UX §5              | Partial: pending/failed UI; no persisted idempotency | M2     | E2E reconnect test         |
| System alerts are outside persisted chat                        | DOMAIN §9                     | Missing                                              | M1     | Toast/history test         |
| URLs open in new tab; no rich text                              | PRD §8, UX §5                 | Not verified                                         | M6     | Component/E2E test         |

## Voice

| Requirement                                               | Source                      | Current                                              | Target | Evidence required                  |
| --------------------------------------------------------- | --------------------------- | ---------------------------------------------------- | ------ | ---------------------------------- |
| Signaling over room WebSocket                             | VOICE §1, CONTRACTS §105    | Legacy: REST `/audio/*`                              | M5     | Contract/route tests               |
| One SFU session and PeerConnection per participant        | VOICE §1                    | Legacy/Not verified: publisher and receiver sessions | M5     | Mocked provider test; manual check |
| TURN credentials default 86,400s                          | VOICE §132                  | Legacy: capped 3,600s                                | M5     | Config/unit test                   |
| Listen-only when microphone denied                        | VOICE §11, PRD §7           | Partial                                              | M5     | E2E permission test                |
| Default unmuted subject to permission                     | PRD §7, VOICE §131          | Legacy: starts muted                                 | M5     | E2E test                           |
| Speaking detection client-only; no server events/state    | DECISIONS 82/130, VOICE §22 | Legacy: server stores and broadcasts speaking        | M5     | Contract/schema audit              |
| Mute server-managed; mute survives same-instance recovery | VOICE §127–128              | Partial                                              | M5     | Recovery test                      |
| No individual volume controls                             | PRD §7                      | Legacy: per-participant volume                       | M5     | UI audit                           |
| Bounded recovery and manual retry                         | VOICE §128                  | Partial                                              | M5     | Failure tests                      |
| Provider contract verified (OQ-05)                        | OPEN_QUESTIONS              | Not verified                                         | M5     | Recorded provider evidence         |

## Video upload

| Requirement                                                     | Source                        | Current                                          | Target | Evidence required              |
| --------------------------------------------------------------- | ----------------------------- | ------------------------------------------------ | ------ | ------------------------------ |
| Upload over WS `upload.*` contracts                             | CONTRACTS §104                | Legacy: REST `/videos/*`                         | M3     | Contract/route tests           |
| PROCESSING/UPLOADING/INTERRUPTED/COMPLETED/DISCARDING           | DOMAIN §5                     | Legacy: `uploading`/`complete` only              | M3     | State tests                    |
| Complete segmentation before upload; keep in memory             | VIDEO §109, DECISIONS 109/116 | Conforms                                         | M3     | Scheduler test                 |
| Stream copy only; no transcode                                  | VIDEO §5                      | Conforms                                         | M3     | FFmpeg command/evidence        |
| One video, one audio if present, optional subtitle              | VIDEO §5                      | Partial                                          | M3     | Fixture tests                  |
| 4 concurrent uploads                                            | VIDEO §110                    | Legacy: sequential                               | M3     | Scheduler test                 |
| Contiguous published prefix; no playlist gaps                   | VIDEO §110                    | Partial                                          | M3     | Out-of-order test              |
| Initial threshold 60s or completion                             | VIDEO §112                    | Legacy: 120s default                             | M3     | Clock test                     |
| Client-trusted completion; no R2 verification                   | VIDEO §115, DECISIONS 115     | Legacy: HEAD verification                        | M3     | Code/test audit                |
| Discard with confirmation, reset, cleanup and upload block      | VIDEO §119                    | Missing                                          | M3     | Integration/E2E test           |
| Interrupted upload retained; host transfer keep/discard         | DOMAIN §5, VIDEO §113         | Legacy: deletes incomplete media on host removal | M3     | Recovery test                  |
| 2 GB decimal default, configurable                              | VIDEO §121, SECURITY §141     | Legacy: 2 GiB dev value                          | M0/M3  | Config/boundary test           |
| Single stable `playlist.m3u8`, EVENT → VOD in place             | VIDEO §111, OQ-03             | Legacy: `live.m3u8` + `playlist.m3u8`            | M3     | Playlist test                  |
| Every playlist/media request → Worker 307 signed GET            | ARCHITECTURE §7               | Legacy: playlists proxied; different paths       | M3     | Redirect/R2 test               |
| Private R2; no proxying media bytes                             | SECURITY §136                 | Partial                                          | M3     | Test/manual evidence           |
| Media path `/api/rooms/:roomId/videos/:videoId/media/:filename` | CONTRACTS                     | Legacy: `/media/...`, `/playlists/...`           | M3     | Route tests                    |
| Cleanup after outstanding signed PUTs (OQ-02)                   | OPEN_QUESTIONS                | Not verified                                     | M3     | Recorded race/cleanup evidence |

## Video playback

| Requirement                                                    | Source                     | Current                   | Target | Evidence required      |
| -------------------------------------------------------------- | -------------------------- | ------------------------- | ------ | ---------------------- |
| HLS.js only                                                    | SECURITY §136, DECISIONS   | Conforms                  | M4     | Code audit             |
| Server-initiated first playback including host                 | CONTRACTS §103, VIDEO §112 | Partial                   | M4     | Integration test       |
| Host play/pause/seek authoritative; viewer controls local      | DOMAIN §7, PRD §6          | Partial                   | M4     | E2E multi-context test |
| Late join/reconnect snapshot rules (IDLE/PLAYING/PAUSED/ENDED) | VIDEO §114                 | Legacy: no ENDED handling | M4     | E2E cases              |
| Position reports every 5s and on transitions                   | CONTRACTS §103             | Missing                   | M4     | Contract/timing tests  |
| Participant list shows timestamp and status                    | UX §4                      | Missing                   | M4     | Component/E2E test     |
| Manual sync with host only; no auto correction                 | DOMAIN §7, PRD §6          | Missing                   | M4     | E2E test               |
| Frontier buffering and resume; ended does not close room       | DOMAIN §7, VIDEO §114      | Partial                   | M4     | Transition tests       |
| Subtitle toggle, authorized fetch, failure isolation           | VIDEO §122                 | Partial                   | M4     | E2E test               |
| No speed/quality/PiP/download UI                               | PRD §6                     | Conforms                  | M4     | UI audit               |

## UX, testing and operations

| Requirement                                                   | Source         | Current                                   | Target | Evidence required      |
| ------------------------------------------------------------- | -------------- | ----------------------------------------- | ------ | ---------------------- |
| Public header/footer and static SEO pages                     | UX §1          | Missing                                   | M6     | Build/output test      |
| Room layout: video left, participants above chat              | UX §2          | Partial                                   | M6     | Component/E2E test     |
| Mobile tabs with unread count                                 | UX §2/§5       | Missing                                   | M6     | Responsive E2E         |
| Confirmations for host leave/terminate/discard                | UX §6          | Partial: leave only; no terminate/discard | M6     | E2E tests              |
| Accessibility: focus, labels, non-colour cues, reduced motion | UX §7          | Partial                                   | M6     | Accessibility checks   |
| Integration tests with real local DO SQLite/R2/WebSockets     | TESTING §1     | Missing                                   | M0     | CI-free local test run |
| Playwright E2E with isolated contexts                         | TESTING §1     | Missing                                   | M0     | Test run               |
| Provider boundaries mocked; no production calls               | TESTING §3     | Partial                                   | M0     | Test audit             |
| Manual browser/device/large-file/SFU acceptance               | TESTING §5     | Missing                                   | M6     | Recorded evidence      |
| Local quality gates and manual deployment; no CI/CD           | INFRASTRUCTURE | Conforms                                  | M0     | Scripts/hooks audit    |
| No structured logging subsystem; never log secrets            | SECURITY §142  | Partial                                   | M0     | Code/log audit         |
| README self-hosting and cost documentation                    | INFRASTRUCTURE | Partial                                   | M6     | Owner review           |

---

## Open decisions required before implementation

| ID   | Decision                                                                                                                                                    | Owner input needed |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| C-01 | Keep `src/` + `worker/` layout and record the deviation from `ARCHITECTURE.md`                                                                              | Approve            |
| C-02 | Treat generic codebase playbooks as non-binding                                                                                                             | Approve            |
| C-03 | Reconstructed `TASKS.md`, `AGENTS.md` and this matrix become the working plan                                                                               | Approve            |
| C-04 | Execution order M0 → M1 → M2 → M5 → M3 → M4 → M6                                                                                                            | Approve            |
| C-05 | Scope of approved UI stack: full Tailwind/shadcn/Lucide/RTL adoption vs minimal required styling                                                            | Approve            |
| C-06 | Whether `docs/engineering/CLIENT_CODEBASE_ARCHITECTURE.md` and `SERVER_CODEBASE_ARCHITECTURE.md` should be moved to a `reference/` folder or marked clearly | Approve            |
