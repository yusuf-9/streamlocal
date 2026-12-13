# Watch Party — Decision precedence and reconciliation

This is a cross-specification amendment register, not a replacement for the detailed specifications. It records previously confirmed changes and resolves stale wording. New implementation choices in [TASKS.md](TASKS.md) and [AGENTS.md](../../AGENTS.md) are proposed for review, not previously confirmed decisions.

| Latest decision | Effective requirement | Earlier text superseded |
|---|---|---|
| 43–44, 76 | Identity and JWT in memory only; refresh/new tab means new admission. Theme alone may persist. | Any earlier refresh identity restoration or persistent session preference. |
| 65–67 | Interrupted media remains playable; replacement host may retain/discard incomplete media; ended host state initializes new viewers paused at zero. | Automatic discard on host transfer; automatic replay or starting late joiners at end. |
| 69 | System alerts transient, outside persisted chat. | Persisted join/leave/host messages. |
| 77 | No deployment-wide concurrent room cap or global registry. | Earlier global capacity limit. |
| 82, 130 | Speaking detection solely client-side; mute status server-managed. | Server-side speaking events or storage. |
| 83, 136–137 | Private R2, direct PUT, authorized Worker GET with 307; JWT Bearer via HLS.js, no cookies/native HLS fallback. Subtitle fetched with authorization. | Earlier deferred media auth, cookie prototype, native HLS fallback in VIDEO. |
| 87, 90 | No normalized name column or uploaded_bytes counter; application enforces case-insensitive uniqueness. | Proposed extra columns. |
| 96–97, then 141 and post-142 amendment | **POST /api/rooms/create-and-join** accepts displayName + turnstileToken; returns room metadata, participant identity, JWT and host status. One verification, creator initial host. Separate POST /api/rooms/:roomId/join remains. No standalone empty-room creation endpoint. Room expiry starts at creation. | CONTRACTS HTTP section and its first-admission amendment; any public flow assuming empty room creation. |
| 103, 112 | Server initiates first playback once threshold reached; host receives same event as viewers. | Host-initiated first playback. |
| 109, 116 | Complete segmentation before upload; retain segmented files in memory until completion/discard. | Concurrent segmentation/upload or incremental memory optimization. |
| 115 | Trust authorized client's completion report; no independent R2 object listing or playlist inspection for completion. | DATA/CONTRACTS completion verification. Cleanup listings remain necessary. |
| 121 | Default 2 GB decimal file limit; configurable environment variables. | Earlier 1 GiB proposal. |
| 125–133 | One SFU session/PeerConnection per participant. Provider-specific schema and signaling provisional until verified. | Any implied final provider-specific fields in DATA/CONTRACTS. |
| 137, 143 | Signed PUT default 300s, GET 90s; cap at room expiry, deny new issuance after revocation; outstanding URLs not individually revocable. | Any stronger implied instant revocation of already issued URLs. |
| 142 | No structured operational logging subsystem in v1; never log credentials. | Earlier structured/native observability logging requirement as a dedicated implementation task. |
| 149–151 | Manual provisioning/deploy; no GitHub Actions/CI/CD; Prettier all branches, plus ESLint/typecheck/all automated tests on main pre-commit. | TESTING CI section, automated deploy and PR CI gates. |
| 152 | 20 participants, 86400s TTL, 120s grace, 2000-character chat max, 15000ms WS request timeout; deployment configurable. | Earlier unspecified limits. |

## Interpretation rules

- [SECURITY.md](../engineering/SECURITY.md) supersedes conflicting authentication, admission and media delivery wording. [INFRASTRUCTURE.md](../engineering/INFRASTRUCTURE.md) supersedes conflicting CI/deployment wording. [VIDEO.md](../specs/VIDEO.md) completion rules supersede earlier verification language. This register takes precedence over stale text in those files.
- No rate limiting, global concurrent-room cap, moderation, persistent media library, user accounts, video calls, recording or transcoding in v1. Turnstile applies to creation/admission; no extra playback challenge is planned. The original note's stream-start Turnstile suggestion was not retained in the final security contracts; confirm only if revisiting scope.
- Room can remain empty after departures until expiry; vacant host succession remains unchanged by combined create-and-join.
- The original specifications are preserved as authored. When implementation finalizes an affected contract, update its source document to remove obsolete wording and retain this record of precedence.
- Technical uncertainties are recorded in [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md). No unverified provider/browser behaviour is treated as an approved fact.
