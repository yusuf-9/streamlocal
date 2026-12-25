# Security specification

Status: confirmed, decisions 134–143. This document supersedes conflicting earlier specifications.

## 134 — JWT authentication

Use jose and HS256 with a deployment secret of at least 256 bits. Issue JWTs only on successful admission. Claims: sub (participant ID), roomId, iat, exp (room expiry), iss, aud. Keep the admission JWT in the current tab's `sessionStorage` under `streamlocal.room.<roomId>` (with page-memory fallback when storage is unavailable) so a refresh can revalidate and reconnect; never store it in `localStorage`, cookies or URLs. Clear stored admission on explicit leave, terminal room state, rejection or expiry. No token refresh or renewal. Host privileges are not claims. Verify signature, algorithm, claims, expiry and current membership. Never log tokens or secrets.

## 135 — WebSocket authentication

Pass `room-v1` and the JWT as WebSocket subprotocol offers. Verify before upgrade; negotiate only `room-v1`. Validate membership in the Room DO. Associate participant identity with the socket using hibernation-compatible attachments. Reconnect using the same token, including after a refresh that revalidates the stored per-tab admission. Reject invalid or expired credentials before upgrade. Do not log authentication headers.

## 136 — Media authentication

Use HLS.js exclusively; native HLS fallback is excluded. Attach the participant JWT as an Authorization Bearer header to every Worker media request. Authenticate subtitle retrieval similarly and load the result locally. Worker verifies JWT and DO validates membership and current video/object access before returning a 307 redirect to a presigned R2 GET URL. Cross-origin redirect must not forward the JWT. R2 serves bytes directly and remains private. No cookies, JWT query parameters or JWT-bearing playlists. Unsupported browsers can still use other room features.

## 137 — Presigned URLs

Deployment defaults: R2_UPLOAD_URL_TTL_SECONDS=300; R2_MEDIA_URL_TTL_SECONDS=90. Scope URLs to a specific object and HTTP operation (PUT or GET respectively). Cap validity at room expiration. Renew upload URLs through authenticated WebSocket requests; issue retrieval URLs on demand. Reject new URLs for discarded video IDs and for all videos in a terminating room. An active replacement has its own prefix and grants. Account for outstanding signed PUTs and in-flight writes with immediate deletion, a delayed sweep and the bucket lifecycle rule described in VIDEO and OQ-02. Do not persist or log signed URLs. Existing signed URLs cannot be individually revoked.

## 138 — Authorization

Derive identity from verified JWT or authenticated socket, never client-supplied identity. Room DO checks membership, lifecycle, current host role for privileged operations, active upload ownership for upload authorization, current video/object membership for media retrieval, and same-room track ownership for SFU subscriptions. Reject new operations in terminating rooms. Centralize reusable authorization checks. Client checks are UX only.

## 139 — Secrets

Use Worker Secrets for JWT, R2 signing, SFU, TURN and Turnstile credentials. Scope R2 credentials to the application bucket. Non-sensitive settings use environment variables; expose only designated public Vite settings. Separate local and production credentials. Git-ignore `.dev.vars`; provide `.dev.vars.example` with placeholders. Never expose permanent credentials. No automated rotation in v1.

## 140 — Validation and browser security

Validate incoming HTTP and WS messages using Zod. Render user content as plain text; allow only HTTP(S) chat links. Validate WebSocket origins. Restrict R2 CORS to application origins and required methods/headers. Validate object keys against the current video prefix. Use HTTPS in production, prohibit external embedding, prevent caching of authentication responses and authorized redirects. Configure CSP compatible with FFmpeg WASM, HLS.js and Turnstile; exact directives deferred to implementation.

## 141 — Resource protection and admission amendment

Require server-side Turnstile verification for both creator and ordinary joiner, once per admission. Replace standalone creation with `POST /api/rooms/create-and-join`, accepting name, displayName and turnstileToken, returning room metadata, participant identity and JWT. Internally create room and admit creator as initial host before returning success; keep operations logically separate. `POST /api/rooms/:roomId/join` remains for other participants. Room expiry begins at creation. This supersedes decisions 96–97 and conflicting earlier first-join semantics.

Default source file limit 2 GB, configurable; configurable participant capacity; room lifetime 24 hours; one active upload per room. Scope signed uploads to approved keys and enforce upload size constraints where supported. Reject oversized WS and chat messages. No application rate limiting, IP bans, reputation, automated moderation or global concurrent room limit. Client-reported source size is not a guarantee of aggregate uploaded size; enforcement capabilities need implementation verification.

## 142 — Logging

Decision 142 as amended by OQ-19 and OQ-21 permits actionable client errors, voluntary bug reports and anonymous daily counters. Only the three aggregate totals are public. Validate both report types with strict shared schemas. Treat room UUIDs and optional error references as untrusted context, never identity or authorization. Use only country from Worker request metadata. Never request browser location or retain IP addresses, coordinates, participant identifiers, credentials, signed URLs, headers, stacks or private room content in diagnostics.

Only the user-submitted bug description accepts free text. Reject recognizable credentials and warn users to omit private information. Never log request bodies. Delete reports after 30 days and retain anonymous counters indefinitely. Other structured operational logging remains deferred.

## 143 — Revocation

Explicit departure immediately invalidates application authorization. Unexpected disconnect retains membership and authorization during the two-minute grace period. Grace expiry permanently invalidates membership. Termination immediately invalidates all participant authorization. Host reassignment immediately revokes previous host privileges. Existing signed GETs can retrieve objects until URL expiry or object deletion. Existing signed PUTs can recreate deleted objects until URL expiry, and an in-flight write may commit after expiry. No blacklist, separate revocation store, refresh or renewal. A stored client admission is only a credential; DO membership remains authoritative and a rejected, departed or expired token cannot restore membership.

## Outstanding implementation details

Exact CSP/CORS directives, authenticated subtitle loading, safe cleanup after outstanding PUTs (including in-flight requests), enforceable upload-size constraints, message size limits and provider-specific SFU/TURN details require implementation validation or later configuration decisions. No claim of completed security testing is made.
