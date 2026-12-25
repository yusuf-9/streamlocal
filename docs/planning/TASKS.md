# Implementation tasks

Status: approved by the owner on 2026-12-14. See DECISIONS.md for the M0 acceptance boundary.

This plan replaces the missing task breakdown referenced by `REVIEW.md` and `DECISIONS.md`. It is derived from the existing specifications; it does not add product scope. `CONFORMANCE.md` is the live definition of done.

See the [reengineering plan](REENGINEERING.md) for the project history, verified baseline and rationale behind the milestone order.

## Prototype baseline at `f12e2b1`

The observations in this section are historical.

- The repository is a working prototype, not an implementation of the current specification set.
- The accepted M0 shell described by `docs/adr/0001-m0-shell.md` is not present in this working tree: Tailwind, shadcn/ui, Lucide, React Testing Library, prerendered public pages and Playwright are absent.
- The server uses a JSON record store (`room_data`, `room_records`) rather than the normalized schema and migrations in `DATA.md`.
- Realtime uses a flat versioned message shape, query-parameter authentication and several REST side channels instead of the confirmed envelope, subprotocol authentication and WebSocket contracts.
- Identity is persisted in `sessionStorage` and survives refresh, which contradicts the confirmed memory-only JWT rule.
- The 101 existing unit tests pass, but they encode legacy behaviour. They are not conformance evidence.

## Milestone map

`OPEN_QUESTIONS.md` uses the milestone IDs below. Keep those meanings even if execution order changes.

| ID  | Milestone                         | Outcome                                                                                                         | Acceptance gate                                              |
| --- | --------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| M0  | Foundation realignment            | Contracts, persistence, auth, configuration, routing shell and test harness match the approved foundation       | Owner review of M0 evidence                                  |
| M1  | Room lifecycle and realtime shell | Create-and-join, admission, WebSocket, grace, host succession, leave, termination and cleanup work end to end   | Multi-browser E2E plus integration evidence                  |
| M2  | Chat                              | Idempotent WebSocket chat with full snapshot history and delivery states                                        | Integration and E2E evidence                                 |
| M3  | Video upload                      | Host selects, stream-copies, segments, authorizes and uploads HLS; discard and recovery work                    | Fixture, integration and manual media evidence               |
| M4  | Video playback                    | Server-initiated playback, host commands, participant positions, sync and buffering behave per the domain rules | Playback E2E and manual browser evidence                     |
| M5  | Voice                             | WS-mediated SFU/TURN voice with mute, listen-only, client-side speaking and recovery                            | Mocked signaling tests plus manual SFU/TURN interoperability |
| M6  | UX and release                    | Public pages, theme, mobile layout, accessibility, confirmations, self-hosting docs and manual acceptance       | Full release acceptance                                      |

### Execution order

The owner approved foundation-first vertical slices: **M0 → M1 → M2 → M5 → M3 → M4 → M6**. Voice is independent of video and is pulled ahead to complete the social room earlier. Milestone IDs are not renumbered because `OPEN_QUESTIONS.md` already references them.

Each milestone has an owner review checkpoint before the next one starts. A milestone may not be declared complete while any of its `CONFORMANCE.md` rows remains `Partial`, `Missing` or `Conflict` without an owner-approved limitation.

---

## M0 — Foundation realignment

Goal: make the substrate trustworthy before changing behaviour.

| ID    | Task                                                                                                                                                                  | Acceptance evidence                                                                                            |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| M0.1  | Approve `CONFORMANCE.md`, this plan and `AGENTS.md`; resolve doc conflicts                                                                                            | Owner sign-off recorded in `OPEN_QUESTIONS.md` or `DECISIONS.md`                                               |
| M0.2  | Confirm repository layout and binding documents                                                                                                                       | Decision recorded; playbooks marked non-binding; `src/` + `worker/` retained unless an approved ADR changes it |
| M0.3  | Align configuration names, defaults and validation with `INFRASTRUCTURE.md`, `VIDEO.md` and `VOICE.md`                                                                | Config unit tests; no chat rate limit; 20 participants; 2,000,000,000-byte limit; WS timeout present           |
| M0.4  | Build the test harness: `tests/integration`, `tests/e2e`, Playwright, script names                                                                                    | `npm run test:unit`, `test:integration`, `test:e2e` pass locally; isolated browser contexts verified           |
| M0.5  | Replace shared contracts with the approved HTTP/WS envelope, error codes and domain schemas                                                                           | Contract tests for valid, malformed, unknown and oversized messages                                            |
| M0.6  | Normalize SQLite schema and add versioned transactional migrations                                                                                                    | Repository tests against local DO SQLite; creation, lookup-without-schema, rollback and re-entry covered       |
| M0.7  | Rebuild identity: room admission JWT, required claims, room-bound verification, no renew endpoint; amended 2026-12-18 for per-tab sessionStorage refresh revalidation | Auth unit/integration tests; refresh revalidates stored admission; no JWT in localStorage, cookies or URLs     |
| M0.8  | Rebuild transport: `room-v1` + JWT subprotocols; Bearer media auth; remove token query parameters                                                                     | Upgrade tests for valid, missing, wrong-room and expired tokens; no token in URLs or logs                      |
| M0.9  | Establish room composition root and authorization helpers                                                                                                             | Unit tests for membership, host and active-upload checks                                                       |
| M0.10 | Add route shell for `/`, `/room/:roomId`, `/about`, `/privacy`, `/terms`; prerender public pages                                                                      | Build output contains static public HTML; room route is client-rendered and excluded from indexing             |
| M0.11 | Replace axios with the injected fetch adapter; adopt the approved UI stack and theme only where required by scope                                                     | Dependency audit; component test smoke test; no unapproved libraries                                           |
| M0.12 | Inventory and delete legacy REST/WS paths that M0 replaces                                                                                                            | No duplicate route or message registration                                                                     |

M0.1–M0.12 use the acceptance scope approved on 2026-12-14. The foundation exposes admission contracts and checks the bounded input. Actual creation, admission, room snapshots, lifecycle transitions and cleanup are M1 work. M0 browser fixtures originally established fresh in-memory identity after reload; the owner's 2026-12-18 amendment now revalidates a per-tab stored admission and reconnects automatically within server membership (see [DECISIONS.md](DECISIONS.md)). Provider media interoperability remains subject to the M3/M4 checks. See [CONFORMANCE.md](CONFORMANCE.md) for the evidence and [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md) for remaining dependencies.

---

## M1 — Room lifecycle and realtime shell

Goal: a participant can create, join, connect, disconnect, reconnect, leave, succeed and terminate a room exactly as specified.

| ID    | Task                                                                                                                | Acceptance evidence                                                                                      |
| ----- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| M1.1  | Implement `POST /api/rooms/create-and-join` and `POST /api/rooms/:roomId/join`                                      | Integration tests: creator is host; joiner is viewer; one Turnstile verification; no standalone creation |
| M1.2  | Enforce trimmed 1–30 code-point names and case-insensitive uniqueness with `NAME_TAKEN`                             | Unicode and concurrent-admission integration tests; names immutable                                      |
| M1.3  | Enforce capacity including disconnected participants; return `ROOM_FULL` and reduced-capacity status                | Concurrent final-slot test admits exactly one participant                                                |
| M1.4  | Implement WS upgrade, first snapshot and `{type, requestId, payload}` envelope                                      | E2E: snapshot arrives before any request is accepted; malformed frames receive structured errors         |
| M1.5  | Implement disconnect grace, 1-second reconnect, same-JWT recovery and host retention                                | Forced-close tests; no Turnstile on same-instance reconnect; grace expiry removes membership             |
| M1.6  | Implement explicit leave, irreversible departure, host succession to oldest connected participant and vacancy rules | Integration and E2E role-transfer tests; old token cannot restore                                        |
| M1.7  | Implement host termination, `room.closed`, socket closure and room-closed UI                                        | E2E closure test; all clients notified; later access shows unavailable                                   |
| M1.8  | Implement expiry and terminal cleanup with persisted retry tasks and `storage.deleteAll()`                          | Deterministic alarm tests; failed R2 deletion retries; no data or alarm remains after purge              |
| M1.9  | Implement system alerts for joins, departures and host changes as transient toasts                                  | E2E toast evidence; alerts absent from chat history                                                      |
| M1.10 | Rebuild room entry/exit UI and connection banner; remove status/renew/leave REST side channels                      | E2E create/join/leave/terminate flows; legacy routes absent                                              |

Local M1 implementation and evidence are recorded in [CONFORMANCE.md](CONFORMANCE.md#m1-local-acceptance--2026-12-14). Independent owner review is the checkpoint before M2.

---

## M2 — Chat

| ID   | Task                                                                                   | Acceptance evidence                                                       |
| ---- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| M2.1 | Implement `chat.send` / `chat.sent` / `chat.message` over WS                           | Integration test: commit before ack; sender-only ack; broadcast to others |
| M2.2 | Persist idempotency with unique `(participant_id, client_message_id)`                  | Duplicate retry returns the existing message without rebroadcast          |
| M2.3 | Include full history in the snapshot and remove REST history/pagination                | Snapshot test contains all messages in deterministic order                |
| M2.4 | Enforce 2,000-character limit and remove chat rate limiting                            | Boundary and over-limit tests; no 429 path                                |
| M2.5 | Implement PENDING/SENT/FAILED client states, reconnect reconciliation and manual retry | E2E reconnect test retains unsent text and does not duplicate             |
| M2.6 | Delete legacy chat REST route, cursor, rate-limit config and related tests             | Route inventory shows no legacy chat path                                 |

Local M2 implementation and evidence are recorded in [CONFORMANCE.md](CONFORMANCE.md#m2-local-acceptance--2026-12-14). Independent owner review is the checkpoint before M5.

---

## M5 — Voice

| ID   | Task                                                                                     | Acceptance evidence                                                                      |
| ---- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| M5.1 | Finalize provider contract from OQ-05                                                    | Documented request/response schemas and provider limits approved                         |
| M5.2 | Move voice signaling onto the room WebSocket                                             | Contract tests for connect/publish/subscribe/renegotiate/TURN/mute/status                |
| M5.3 | Implement one SFU session and PeerConnection per stream                                  | Integration test with mocked provider; subscription targets validated against membership |
| M5.4 | Implement listen-only, default-unmuted permission flow, mute without unpublish and retry | Component/E2E tests for denied permission, later capture and mute persistence            |
| M5.5 | Remove server-side speaking state and events; implement local RMS detection              | No speaking fields or events in contracts, persistence or broadcast                      |
| M5.6 | Align TURN TTL (86,400s default) and recovery limits with `VOICE.md`                     | Config tests; mocked failure/retry tests; manual provider check                          |
| M5.7 | Remove per-participant volume controls and legacy REST audio routes                      | UI audit and route inventory                                                             |

M5 implementation and supporting evidence are recorded in [CONFORMANCE.md](CONFORMANCE.md#m5-local-and-development-provider-acceptance--2026-12-14).

---

## M3 — Video upload

| ID    | Task                                                                                                        | Acceptance evidence                                                                   |
| ----- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| M3.1  | Validate FFmpeg WASM capabilities and publish the supported matrix (OQ-01)                                  | Documented evidence with fixture results                                              |
| M3.2  | Implement selection and validation: one video, one audio if present, optional subtitle                      | Fixture tests for multi-track, audio-less, video-less and unsupported files           |
| M3.3  | Complete segmentation before upload; keep files in memory; release on completion/discard                    | Unit/E2E test observes no upload before segmentation finishes                         |
| M3.4  | Implement WS `upload.start`, `upload.authorize`, `upload.progress`, `upload.complete`, `upload.discard`     | Integration tests for host-only authorization, manifest validation and idempotency    |
| M3.5  | Implement signed PUTs, four concurrent uploads, contiguous-prefix playlist and no duplicate successful PUTs | Upload scheduler tests with out-of-order completion                                   |
| M3.6  | Implement 60-second initial threshold or completion; persist authoritative playback transition              | Integration test emits `playback.started` exactly once including host                 |
| M3.7  | Implement interrupted/resume behavior, ownership recheck and host-transfer retention/discard                | Recovery tests; successful segments are not reuploaded; successor can keep or discard |
| M3.8  | Implement discard: stop work, reject authorization, reset playback, delete prefix and retry cleanup         | Integration test replaces video while discarded media awaits cleanup                  |
| M3.9  | Implement private R2, 307 media delivery, authorized playlist/subtitle fetch and cache controls             | Real local R2 test; redirects; no media proxying; no JWT in URLs                      |
| M3.10 | Align file-size validation and remove HEAD-based completion verification                                    | Boundary tests at 2,000,000,000 bytes; completion trusts client report                |
| M3.11 | Delete legacy REST video routes and the JSON upload record                                                  | Route and schema inventory                                                            |

M3 local acceptance and the outstanding provider checks are recorded in [CONFORMANCE.md](CONFORMANCE.md#m3-local-acceptance--2026-12-15) and [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md#m3-upload-validation--2026-12-15).

---

## M4 — Video playback

| ID   | Task                                                                              | Acceptance evidence                                                                  |
| ---- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| M4.1 | Use HLS.js exclusively; remove native HLS fallback assumptions                    | Browser capability test and UI error state                                           |
| M4.2 | Implement snapshot initialization for IDLE, PLAYING, PAUSED and ENDED             | Integration/E2E cases for late join and reconnect                                    |
| M4.3 | Implement host play/pause/seek/end commands and `playback.started/changed` events | Integration test: host commands persist before broadcast; viewer commands stay local |
| M4.4 | Implement participant position reports every five seconds and on transitions      | Contract and integration tests; extrapolation and disconnected last-known position   |
| M4.5 | Implement participant list playback timestamp and status                          | Component test and E2E observation                                                   |
| M4.6 | Implement viewer “Sync with host” and no automatic corrective seeking             | E2E test: sync changes only the viewer; drift remains otherwise                      |
| M4.7 | Implement frontier buffering, resume, ended behavior and no auto-replay           | Playback transition tests                                                            |
| M4.8 | Implement authorized subtitles and local toggle without disrupting video          | E2E subtitle test and failure isolation                                              |
| M4.9 | Remove legacy playback events, version field and REST coupling                    | Contract inventory                                                                   |

---

## M6 — UX and release

| ID   | Task                                                                                            | Acceptance evidence                               |
| ---- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| M6.1 | Complete `/about`, `/privacy`, `/terms`, SEO metadata and public footer/header                  | Prerendered HTML and direct-navigation E2E        |
| M6.2 | Complete light/dark theme, reduced motion, focus and status cues                                | Accessibility smoke checks and component tests    |
| M6.3 | Complete mobile portrait/landscape layout, chat/participant tabs and unread count               | Responsive E2E and manual device checks           |
| M6.4 | Complete confirmations for host leave, termination and discard; feature-local errors and toasts | E2E confirmation coverage                         |
| M6.5 | Verify final CSP/CORS and production build (OQ-08)                                              | Production build inspection and browser checks    |
| M6.6 | Run browser/device matrix, large-file, SFU/TURN and cleanup acceptance                          | Recorded manual evidence per `TESTING.md`         |
| M6.7 | Update README self-hosting, provisioning, secrets, limits and costs                             | Owner review against `INFRASTRUCTURE.md`          |
| M6.8 | Final conformance audit                                                                         | Every row `Conforms` or owner-approved limitation |

---

## Cross-cutting rules

- No application-level rate limiting, accounts, moderation, global room cap, transcoding, recording or persistent media library.
- No new infrastructure, persistent model or major dependency without an approved ADR.
- No CI/CD pipeline in v1; local quality gates and manual deployment only.
- Follow the approved OQ-19 and OQ-21 diagnostic limits. Never log credentials.
- Feature failures must remain isolated: chat, voice and video must not take each other down.

## OQ-21 — Diagnostics and usage

| Task  | Behaviour                                                    | Acceptance                                                                  |
| ----- | ------------------------------------------------------------ | --------------------------------------------------------------------------- |
| OBS-1 | Aggregate server events in D1 and show public landing totals | Concurrent admissions, playback starts, retries, reconnects and D1 outages  |
| OBS-2 | Filter routine errors and enrich actionable reports          | Support IDs, historical UTC conversion, privacy exclusions and expiry       |
| OBS-3 | Accept voluntary bug reports before and after admission      | Accessible dialog, invalid input, retry, duplicate suppression and deletion |
