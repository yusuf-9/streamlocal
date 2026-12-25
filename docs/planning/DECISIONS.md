# Watch Party — Decision precedence and reconciliation

This is a cross-specification amendment register, not a replacement for the detailed specifications. It records previously confirmed changes and resolves stale wording. New implementation choices in [TASKS.md](TASKS.md) and [AGENTS.md](../../AGENTS.md) are proposed for review, not previously confirmed decisions.

| Latest decision                        | Effective requirement                                                                                                                                                                                                                                                                                          | Earlier text superseded                                                                                                                        |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 43–44, 76; 2026-12-18 amendment        | Room admission JWT is kept in the current tab's sessionStorage for refresh revalidation and automatic rejoin within server-authorized membership; a new tab or reopening requires new admission. Theme may persist in localStorage. Server membership and grace remain authoritative.                          | Exclusive memory-only JWT; refresh and new tab both always requiring new admission when the same tab can restore server-authorized membership. |
| 65–67                                  | Interrupted media remains playable; replacement host may retain/discard incomplete media; ended host state initializes new viewers paused at zero.                                                                                                                                                             | Automatic discard on host transfer; automatic replay or starting late joiners at end.                                                          |
| 69                                     | System alerts transient, outside persisted chat.                                                                                                                                                                                                                                                               | Persisted join/leave/host messages.                                                                                                            |
| 77                                     | No deployment-wide concurrent room cap or global registry.                                                                                                                                                                                                                                                     | Earlier global capacity limit.                                                                                                                 |
| 82, 130                                | Speaking detection solely client-side; mute status server-managed.                                                                                                                                                                                                                                             | Server-side speaking events or storage.                                                                                                        |
| 83, 136–137                            | Private R2, direct PUT, authorized Worker GET with 307; JWT Bearer via HLS.js, no cookies/native HLS fallback. Subtitle fetched with authorization.                                                                                                                                                            | Earlier deferred media auth, cookie prototype, native HLS fallback in VIDEO.                                                                   |
| 87, 90                                 | No normalized name column or uploaded_bytes counter; application enforces case-insensitive uniqueness.                                                                                                                                                                                                         | Proposed extra columns.                                                                                                                        |
| 96–97, then 141 and post-142 amendment | **POST /api/rooms/create-and-join** accepts displayName + turnstileToken; returns room metadata, participant identity, JWT and host status. One verification, creator initial host. Separate POST /api/rooms/:roomId/join remains. No standalone empty-room creation endpoint. Room expiry starts at creation. | CONTRACTS HTTP section and its first-admission amendment; any public flow assuming empty room creation.                                        |
| 103, 112                               | Server initiates first playback once threshold reached; host receives same event as viewers.                                                                                                                                                                                                                   | Host-initiated first playback.                                                                                                                 |
| 109, 116                               | Complete segmentation before upload; retain segmented files in memory until completion/discard.                                                                                                                                                                                                                | Concurrent segmentation/upload or incremental memory optimization.                                                                             |
| 115                                    | Trust authorized client's completion report; no independent R2 object listing or playlist inspection for completion.                                                                                                                                                                                           | DATA/CONTRACTS completion verification. Cleanup listings remain necessary.                                                                     |
| 121                                    | Default 2 GB decimal file limit; configurable environment variables.                                                                                                                                                                                                                                           | Earlier 1 GiB proposal.                                                                                                                        |
| 125–133                                | One SFU session/PeerConnection per stream (amended below). Follow the provider exchange and cleanup locators documented in VOICE.md for M5.                                                                                                                                                                    | Any implied final provider-specific fields in DATA/CONTRACTS.                                                                                  |
| 137, 143                               | Signed PUT default 300s, GET 90s; cap at room expiry, deny new issuance after revocation; outstanding URLs not individually revocable.                                                                                                                                                                         | Any stronger implied instant revocation of already issued URLs.                                                                                |
| 142                                    | Diagnostics under OQ-19 and OQ-21. Never log credentials.                                                                                                                                                                                                                                                      | Earlier structured/native observability logging requirement as a dedicated implementation task.                                                |
| 149–151                                | Manual deploy, Terraform per ADR 0008; no GitHub Actions/CI/CD; Prettier all branches, plus ESLint/typecheck/all automated tests on main pre-commit.                                                                                                                                                           | TESTING CI section, automated deploy and PR CI gates.                                                                                          |
| 152                                    | 20 participants, 86400s TTL, 120s grace, 2000-character chat max, 15000ms WS request timeout; deployment configurable.                                                                                                                                                                                         | Earlier unspecified limits.                                                                                                                    |

## Interpretation rules

- [SECURITY.md](../engineering/SECURITY.md) supersedes conflicting authentication, admission and media delivery wording. [INFRASTRUCTURE.md](../engineering/INFRASTRUCTURE.md) supersedes conflicting CI/deployment wording. [VIDEO.md](../specs/VIDEO.md) completion rules supersede earlier verification language. This register takes precedence over stale text in those files.
- No rate limiting, global concurrent-room cap, moderation, persistent media library, user accounts, video calls, recording or transcoding in v1. Turnstile applies to creation/admission; no extra playback challenge is planned. The original note's stream-start Turnstile suggestion was not retained in the final security contracts; confirm only if revisiting scope.
- Room can remain empty after departures until expiry; vacant host succession remains unchanged by combined create-and-join.
- The original specifications are preserved as authored. When implementation finalizes an affected contract, update its source document to remove obsolete wording and retain this record of precedence.
- Technical uncertainties are recorded in [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md). No unverified provider/browser behaviour is treated as an approved fact.

## M0 scope and checkout decisions

The owner approved C-01 through C-06 and the foundation-only cutover on 2026-12-14.

- Keep one package and Worker deployment with client code under `src/`, Worker code under `worker/`, and runtime-independent contracts under `src/shared/`. This amends the layout in ARCHITECTURE §2. Follow ADR 0002.
- Adopt the reconstructed guide, tasks and matrix with the documented precedence. Both architecture playbooks are reference material and remain at their current paths.
- Follow M0 → M1 → M2 → M5 → M3 → M4 → M6. Keep the existing milestone IDs.
- Apply ADR 0001 to the public and room shell. Include the system-default theme with optional local override. Final public copy, room layouts and accessibility acceptance belong to M6.
- M0 owns the contracts, storage, JWT, origin and authorization boundaries. Verify admission inputs, upgrades and media through local fixtures. M1 connects public admission to rooms and adds the first snapshot, reconnect, explicit departure, succession, expiry and cleanup. Feature routes for chat, voice, upload and playback return in their assigned milestones. The prototype stays available in Git history.
- Keep the existing Room class and SQLite namespace. Detect legacy room tables and fail closed without altering the database. Never run a destructive conversion as part of M0. Before deploying over an existing environment, verify active rooms and outstanding media writes, then obtain approval for a drain or migration if needed.
- Use Vitest 4 with the Cloudflare Workers Vitest integration, Playwright for browser tests and Node 24.24.0 for the reproducible local setup.

## M3 browser PUT amendment

The owner directed removal of `If-Match` from browser uploads on 2026-12-15. Per-object presigned PUTs are unconditional. Grants carry object URLs and expiration, and authorization does not create R2 placeholders. This supersedes the conditional-write mechanism in VIDEO and the earlier OQ-02 evidence.

Discard and termination still revoke application access, delete the affected R2 prefix and schedule a durable sweep for five minutes after the latest grant expires. An already issued PUT can recreate an object after deletion, including user media that commits after the delayed sweep. A deployed bucket's `rooms/` lifecycle rule is the backstop for those objects. See OQ-02 for the remaining deployment verification.

## M6 room toolbar refinement

The owner directed removal of the Room information action and popover on 2026-12-15. Show creation and expiry timestamps inline below the room media, with the explanation that expiry applies even when the room is empty. This supersedes the popover requirement in UX §2 while preserving the timestamps and expiry rule in the PRD.

## Deployment configuration source

The owner approved moving deployment defaults to top-level `vars.APP_SETTINGS` in `wrangler.jsonc` and using named environment `vars.APP_SETTINGS` for overrides. The build derives the Worker and browser settings from these values. Local `.dev.vars` and production Worker Secrets supply credentials. The R2 signer derives its bucket name from the selected `MEDIA` binding configuration. This supersedes the local dotenv merge recorded in the M1 acceptance evidence.

## Session persistence and automatic rejoin amendment — 2026-12-18

The owner directed a refresh to restore the same participant automatically without a rejoin/new-user prompt, while keeping server membership authoritative and avoiding server-side removal delays.

- Persist only schema-validated admission responses in the current tab's `sessionStorage` under `streamlocal.room.<roomId>`. Never save admission JWTs to `localStorage`, cookies or URLs. If `sessionStorage` is unavailable or fails, use a page-memory fallback. Discard malformed, mismatched or expired records.
- On room entry with a stored admission, revalidate with a read-only `GET /api/rooms/:roomId/membership` request using `Authorization: Bearer <JWT>`. A matching 200 reconnects with the stored token. Definitive 401/403 responses and malformed input clear storage and show the join form with a notice; missing, expired or terminated rooms clear storage and show the unavailable state. Transient failures keep the stored admission and delegate to normal socket recovery with the server-provided settings; the client never hardcodes membership or grace lifetimes.
- Remove the rejoin/new-user prompt. Do not send `room.leave` from `beforeunload`, add a server closing delay or delayed removal machinery, or poll authoritative room state. Tab close remains an ordinary disconnect. Explicit leave, terminal room states and connection-unavailable outcomes clear the stored identity.
- The membership endpoint is read-only: it checks current room state and member/grace authorization without lifecycle reconciliation, participant mutations or alarm scheduling.
- This supersedes decisions 43–44 and 76 for current-tab refresh persistence. PRD §2/§10, DOMAIN §3, UX §1/§7, SECURITY §134, ARCHITECTURE §5/§6, CONTRACTS HTTP/WS notes and the public privacy copy are updated accordingly.

## Public copy, room chrome and voice labels — 2026-12-19

The owner directed the remaining client backlog on 2026-12-19.

- Landing copy stays welcoming and emphasises local video streaming with no quality loss. About explains the motivation, the author (Yusuf, github.com/yusuf-9) and the existing operational limits. Privacy and Terms are operational policies for the running service.
- Public header replaces the About link with a GitHub icon to the repository. About remains in the footer. The footer credits Yusuf and links to the GitHub profile.
- Admission and invitation errors stay inline on the form and use the danger colour. They are not toasts.
- Player controls hide after pointer or touch idle, including inline playback on touch devices. Fullscreen idle hiding is unchanged.
- Participant voice labels include Publishing for the local microphone and Subscribing for remote audio that is not yet attached.
- Compact room layouts list Participants before Chat and select Participants by default.
- This supersedes the About purpose in PRD §1 and UX §1, the compact tab order in UX §2, and the participant-list voice wording in UX §4.

## Microphone audio processing — 2026-12-19

The owner confirmed that Streamlocal should keep the microphone processing introduced in `3ff0b14`. Request echo cancellation, noise suppression and automatic gain control through `getUserMedia`. The browser determines which settings it can apply. This resolves OQ-18 and supersedes the previous instruction to disable processing in PRD §7 and VOICE §131.

## Reconnect retry timing amendment — 2026-12-20

The owner directed the client to wait one second after the previous WebSocket connection attempt closes or fails before starting another, instead of treating the one-second retry interval as a per-attempt handshake deadline that immediately launches a replacement while the prior upgrade is still pending. Keep one connection attempt in flight until it receives the first snapshot or closes/errors, bounded by the overall admission expiry and reconnect grace deadline. No server-side connection fencing is added. This supersedes the one-second attempt-budget wording in [CONTRACTS.md](../engineering/CONTRACTS.md#connection-lifecycle-106) and the earlier F-02/F-03 validation note in [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md).

## Client error reporting amendment — 2026-12-20

Owner approval of OQ-19 amends decision 142 for v1. Report client failures including pre-admission errors to a dedicated D1 database per environment. Use a client-generated UUID per occurrence and display it with feature feedback. Retain reports for 30 days. Preserve original error JSON fields only through the explicit allowlist in the shared contract. Credential and content exclusions remain in force. See [ADR 0003](../adr/0003-client-error-reporting.md).

## SFU request deadline — 2026-12-20

The owner requested removal of the five-second Worker deadline for Cloudflare SFU requests (OQ-10, M5.6). Allow the provider request to settle and keep reporting runtime and provider timeouts. The TURN credential deadline and browser WebSocket command deadline remain unchanged.

## Voice session creation order — 2026-12-20

Create the SFU session immediately before the first publication or subscription (VOICE §126). For an initial microphone publication, finish gathering the local offer first. For an initial subscription, the SFU supplies the offer, so connect when a remote publication is available. Reuse the same session when microphone access arrives later. The single PeerConnection and serialized negotiations in §125 remain unchanged.

Prioritize subscriptions when joining or recovering. If a remote publication arrives during initial local offer gathering, abandon the unsent offer and replace the unnegotiated peer before connecting to the SFU. Preserve capture, mute and TURN settings. Finish an exchange already submitted to the server before starting another.

## Independent voice streams — 2026-12-20

The owner approved one RTCPeerConnection and Cloudflare SFU session per stream. This amends decisions 125–128 and supersedes the single-connection and subscription-priority rules. Publish once per live microphone and receive each remote publication independently. Keep one public voice summary per participant. Keep session IDs private and scope failures, retries and cleanup to the owning stream. See ADR 0004.

## Adaptive ICE gathering — 2026-12-20

The owner approved candidate pooling, adaptive gathering and timing diagnostics for publication and subscription (VOICE §§126–128). This supersedes waiting indefinitely for complete gathering. Prefer both server-reflexive and relay candidates, accept either after 1.5 seconds and use any available candidate at 10 seconds. The deadlines apply only to gathering the local SDP. Keep established peers and the existing event-driven transport recovery policy.

## Voice media sessions and readiness — 2026-12-20

The owner approved distinct publishing and subscribing exchanges, including a separate subscriber session creation acknowledgement before requesting the offer. Associate each peer with one media session and each subscription with its publisher session. Replace the stored participant voice summary with a publisher projection. Advertise the publication only after WebRTC connects. Display the local publisher's state on the self row and the viewer's own receiver state for each available remote publisher. This amends decisions 92, 105 and 125–129 and supersedes the earlier attachment-based participant labels. See [ADR 0005](../adr/0005-voice-media-sessions.md).

## Mobile playback during microphone capture — 2026-12-20

The owner reported that disabling echo cancellation restored video audio quality on mobile during voice chat and approved this change for release. This amends the 2026-12-19 microphone decision for PRD §7 and VOICE §131. Request `echoCancellation: false` on all devices. Keep noise suppression and automatic gain control enabled where supported.

## Named invitations and room feedback — 2026-12-21

The owner requires a room name at creation. This amends the earlier create-and-join contract. Trim the name and accept 1–80 UTF-16 code units. Existing rooms receive “Watch room”. Anyone with an active invitation may read the name before admission. All other room data remains behind admission.

Show the name in the room header. Remove the extra status row above the player. Announce arrivals and departures with sound and transient information toasts, including in fullscreen. Show upload preparation phases and the configured playback threshold to explain when viewing can begin.

## Immediate video replacement after discard — 2026-12-21

The owner approved [ADR 0007](../adr/0007-independent-video-cleanup.md). This amends decisions 89–91, 94, 103–104, 119 and 123. A room has at most one active video and may retain multiple discarded videos pending cleanup. Confirmed discard of an incomplete upload frees the active slot as soon as the transaction commits. The previous requirement to block replacement through the final R2 sweep is superseded. Completed videos remain final.

Each discarded video keeps its own upload and cleanup deadline. Its former upload grants may still admit late writes, so immediate deletion, the delayed sweep and bucket lifecycle fallback still apply. Failure retains durable work for retry. Playback and authorization follow the active video. Old messages, cleanup retries and late replies must never reset the replacement or expose retired media.

## Terraform provisioning — 2026-12-21

The owner approved [ADR 0008](../adr/0008-terraform-provisioning.md) for OQ-20. This amends decisions 149–151 to permit Terraform provisioning alongside manual setup. Wrangler deployments remain manual. GitHub Actions remains out of scope.

Owner amendment to OQ-20 on 2026-12-21. Reuse the Cloudflare user token for Terraform state instead of creating a separate bucket-scoped token. Derive R2 credentials in memory. This grants the backend the same account-wide R2 permissions as the provider.

## Production Realtime provisioning — 2026-12-21

The owner requested replacing the production SFU application and TURN key under ADR 0008. Terraform manages both resources. After a successful apply the helper synchronizes their four credentials into the private production environment file. Worker deployment remains manual. Development resources remain separate.

## Development infrastructure — 2026-12-21

The owner requested separate Terraform runs for local development and production under ADR 0008. Each uses a separate remote state key and local backend cache. Development provisioning synchronizes development D1 and Turnstile settings and preserves the existing external voice pair by default. Fresh accounts may opt into Terraform-managed development voice. Production deployments and database migrations remain manual.

## Environment synchronization — 2026-12-22

The owner requested synchronization of all existing Worker settings for both environments. This expands the production voice-only sync in ADR 0008's implementation. Preserve existing JWT secrets and external credentials. Terraform can optionally provision a bucket-scoped media token per environment. Keep the Terraform backend token separate from application credentials. Both environments synchronize public D1 and Turnstile bindings. Migrations and deployment remain manual.

## Diagnostics and public totals — 2026-12-23

OQ-21 amends decision 142 and OQ-19. Count successful creations, first server playback starts and successful new admissions including hosts. Publish aggregate lifetime totals since rollout. Keep anonymous UTC daily counters indefinitely. Exclude reconnects and avoid cross-room identification.

Only unexpected or actionable failures receive automatic reports. Accept voluntary bug descriptions and optional support references before or after admission. Both report types may include the room UUID and Cloudflare country. Use readable UTC receipt times, retain reports for 30 days, and exclude credentials, raw IP addresses and participant identifiers. See [ADR 0003](../adr/0003-client-error-reporting.md).
