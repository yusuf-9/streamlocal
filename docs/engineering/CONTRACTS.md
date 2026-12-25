# Communication contracts

Status: confirmed decisions 96–107 with implementation details for M1, M2, M3 and M5.

## HTTP (96–97, superseded in part by 141 and the combined admission amendment)

Same-origin, unversioned API. JSON except upgrades and redirects.

| Method | Route                                              | Contract                                                                         |
| ------ | -------------------------------------------------- | -------------------------------------------------------------------------------- |
| POST   | /api/rooms/create-and-join                         | `{name, displayName, turnstileToken}` returns 201 with the admission response    |
| GET    | /api/rooms/:roomId/invitation                      | Returns only {name} for active rooms, otherwise 404. No caching.                 |
| POST   | /api/rooms/:roomId/join                            | `{displayName, turnstileToken}` returns 201 with the admission response          |
| GET    | /api/rooms/:roomId/membership                      | Bearer-authenticated read-only `{roomId, participantId}` membership revalidation |
| GET    | /api/rooms/:roomId/ws                              | Authenticated WebSocket upgrade                                                  |
| GET    | /api/rooms/:roomId/videos/:videoId/media/:filename | Authorized 307 redirect to short-lived signed R2 GET URL                         |

Both admission endpoints limit the JSON body to 16,384 bytes, including whitespace and escapes. A streamed body exceeding the limit is cancelled and rejected with HTTP 413 and INVALID_INPUT before verification. Malformed UTF-8, JSON and invalid fields return HTTP 400 and INVALID_INPUT.

Both operations verify Turnstile once and return `{roomId, createdAt, expiresAt, participantId, token, isHost}` with `Cache-Control: no-store`. The creator becomes the initial host in the transaction that writes the room, initial playback and disconnected participant. Room lifetime begins at creation. A later admission to a vacant room gets the host role only on connection. No standalone creation route exists. Admission validates 1–30 trimmed Unicode code points and reserves names through disconnect grace.

`GET /api/rooms/:roomId/membership` requires `Authorization: Bearer <JWT>` and returns `{roomId, participantId}` with `Cache-Control: no-store` when the verified JWT matches a currently authorized member of an ACTIVE room. Invalid or expired tokens return 401 `UNAUTHORIZED`; a missing, departed, grace-expired or non-active membership returns 403 `FORBIDDEN`; a missing, expired or terminated room returns 404 `ROOM_UNAVAILABLE`. The check is read-only: it does not reconcile lifecycle state, remove participants or schedule alarms.

The browser persists a validated admission in the current tab's `sessionStorage` under `streamlocal.room.<roomId>` (with a page-memory fallback when storage is unavailable) so a refresh can call the membership endpoint before reconnecting. It is never stored in `localStorage`, cookies or URLs, and is cleared on leave, terminal room state, rejection or expiry. A new tab requires a new admission. Server membership and grace remain authoritative; definitive preflight rejection falls back to the join form or unavailable state, while transient failure leaves normal socket recovery with the configured settings.

The browser offers `room-v1` and the JWT as separate WebSocket subprotocols. Only `room-v1` is negotiated. The Worker verifies the origin and room-bound HS256 JWT. The room verifies membership and deadlines. The first frame is a snapshot. Identity and credentials are held only in page memory and the current tab's admission sessionStorage.

## Envelope and errors (98–99)

Requests: `{type, requestId, payload}`. Acknowledgements use the same requestId. Unsolicited events and fire-and-forget updates omit requestId. JSON, domain.action naming, dedicated payload schemas. Acknowledge sender only and broadcast resulting changes to others where applicable. Commit before acknowledgement/broadcast.

HTTP errors: `{code, message}` with appropriate HTTP status. WS errors: `{type: "error", requestId?, payload: {code, message}}`. Stable UPPER_SNAKE_CASE codes, shared TypeScript definition, safe display messages; no internal details. Feature-specific codes defined with feature contracts.

Recovery uses the stable code. The message can explain which operation failed and why, including a browser challenge failure, server verification timeout, room admission failure or session issuance failure. The client displays only recognized explanations from the shared contracts. Unknown messages fall back to the operation or domain error. Never forward exception text, provider responses or credentials.

## Snapshot (100)

First application message on each connection is `room.snapshot` with payload `{room: Room, selfParticipantId: string, participants: Participant[], messages: ChatMessage[], video: Video|null, upload: Upload|null, playback: RoomPlayback, participantPlaybacks: ParticipantPlayback[], voiceSessions: VoiceSession[]}`. Exclude permanently departed participants but retain their chat attribution. Replace server-derived client state on reconnect; preserve local unsent input and mic preferences. Incremental events follow without gaps; no polling or periodic snapshots.

## Room lifecycle (101)

| Request        | Ack             |
| -------------- | --------------- |
| room.leave     | room.left       |
| room.terminate | room.terminated |

Events: `participant.joined` (Participant, on HTTP admission); `participant.connected` (participantId, on WS connection/reconnection); `participant.disconnected` (participantId, disconnectedAt); `participant.left` (participantId, explicit leave or grace expiry); `host.changed` (new host participant ID or null); `room.closed` (reason EXPIRED or TERMINATED). Server detects disconnection. Explicit leave is acknowledged before closing the sender socket with code 1000 and reason `Left`. A matching room.left still confirms departure after a request timeout. If the acknowledgement is lost, only that specific close with an outstanding leave on the current socket confirms departure. Other disconnects retain normal recovery behavior. Host-only termination acknowledged before room.closed broadcast and socket closure.

## Chat (102)

`chat.send` payload `{clientMessageId, body}`; `chat.sent` acknowledgement and `chat.message` broadcast payload `{id, clientMessageId, participantId, displayName, body, createdAt}`. Server assigns ID and timestamp, derives identity from connection, validates and persists before sending. Duplicate participant/clientMessageId returns existing message without rebroadcast. requestId correlates requests; clientMessageId provides idempotency. History only in snapshot. No read/delivery receipts or typing indicators. Bodies are stored as submitted after validating that they contain non-whitespace text, no unpaired surrogates and at most the configured code-point limit; invalid bodies return `CHAT_INVALID`. `chat.send` frames are bounded to 16,384 UTF-8 bytes while lifecycle requests remain within 4,096.

## Playback (103)

Host requests `playback.play`, `playback.pause`, `playback.seek`, `playback.end` carry videoId and the current, target or final position as appropriate; acknowledgement `playback.updated` carries videoId and authoritative state. Server validates seek within available duration and persists host commands before acknowledgement/broadcast.

All participants send `playback.position` (videoId, position, status) every five seconds and immediately on local play/pause/seek/buffering/recovery/completion; no ack. Server broadcasts `participant.playback.updated` (videoId, participantId, position, status, timestamp) to others. Viewer controls local only. Sync with host uses latest authoritative state locally; no automatic corrective seeking.

Server events:

- `playback.started`: authoritative state, all participants including host.
- `playback.changed`: videoId and authoritative state, others for host requests; everyone for server changes.
- `video.discarded`: videoId and reset playback state together. Apply only to the matching active video and clear participant reports.

Server initiates first playback when reported upload progress meets playable threshold (or full availability per domain rules), atomically transitioning IDLE to PLAYING. Host handles playback.started identically to viewers; autoplay restrictions may require local interaction. Host controls subsequent authoritative playback.

## Video upload (104)

| Host request     | Ack                      | Payload purpose                            |
| ---------------- | ------------------------ | ------------------------------------------ |
| upload.start     | upload.started           | Video metadata, selected tracks            |
| upload.authorize | upload.authorized        | Object manifest                            |
| upload.progress  | upload.progress.accepted | Uploaded segment count, available duration |
| upload.complete  | upload.completed         | Video ID                                   |
| upload.discard   | upload.discard.accepted  | Video ID                                   |

Events: `video.created`, `upload.updated`, `upload.interrupted`, `upload.finished`, and `playback.started` carry the current video, upload and room playback snapshot. `video.discarded` and `upload.discard.accepted` carry `{videoId, playback}` immediately after the discard transaction commits. Cleanup sends no further playback events. Start carries a client `startId` reused to recover a lost acknowledgement. Authorize takes the video ID, canonical init, ordered segments and durations, optional captions, playlist, and a window offset. The optional `playlistOnly` flag refreshes only the playlist grant. Replies include the video ID, expiration and object-keyed URLs for unconditional PUTs. The manifest is bounded to 8,192 segments and 524,288 UTF-8 bytes. Media paths are derived from the room and video IDs.

Progress reports the published contiguous count and duration. The client may repeat an equal report after a lost acknowledgement. Completion trusts the authorized client's report and does not inspect R2, per decision 115. Discard acknowledgement frees the active slot while cleanup continues. Reject starts that replay a retired startId and reject commands or reports targeting any video other than the active one. No media bytes travel over WebSocket.

## Voice (105)

Commands and private replies use `{type, requestId, payload}`. The room derives the sender from the authenticated socket. Each creation reply identifies one attempt with a fresh server-assigned UUID. The publisher's UUID is also its SFU track name. Only the server knows the provider session IDs.

| Request                         | Payload                                        | Reply                            | Reply payload        |
| ------------------------------- | ---------------------------------------------- | -------------------------------- | -------------------- |
| voice.turn.credentials          | `{}`                                           | voice.turn.credentials.issued    | `{iceServers}`       |
| voice.publisher.session.create  | `{}`                                           | voice.publisher.session.created  | `{publicationId}`    |
| voice.publisher.offer           | `{publicationId, mid, description}`            | voice.publisher.answer           | `{description}`      |
| voice.publisher.connected       | `{publicationId}`                              | voice.publisher.connected.ack    | `{}`                 |
| voice.publisher.mute            | `{publicationId, micStatus}`                   | voice.publisher.mute.updated     | Publisher summary    |
| voice.publisher.session.close   | `{publicationId}`                              | voice.publisher.session.closed   | `{}`                 |
| voice.subscriber.session.create | `{participantId, publicationId}`               | voice.subscriber.session.created | `{subscriptionId}`   |
| voice.subscriber.offer.request  | `{publicationId, subscriptionId}`              | voice.subscriber.offer           | `{mid, description}` |
| voice.subscriber.answer         | `{publicationId, subscriptionId, description}` | voice.subscriber.answer.accepted | `{}`                 |
| voice.subscriber.connected      | `{publicationId, subscriptionId}`              | voice.subscriber.connected.ack   | `{}`                 |
| voice.subscriber.session.close  | `{publicationId, subscriptionId}`              | voice.subscriber.session.closed  | `{}`                 |

The publisher offers one sending audio track. The SFU answers. Once the browser applies the answer and observes a connected transport, it reports connectivity for that publication. The room commits the transition before announcing availability. Repeated reports are safe and cannot reannounce the same publisher.

A subscription targets the named participant's current connected publication. The SFU offers the receiving track. The browser answers on that peer and reports connectivity after answer acceptance. Consume the answer slot before contacting the SFU to prevent replay. A stale close or connectivity report cannot affect a replacement. Subscriber state remains private.

`voice.publisher.updated`, `voice.publisher.available` and `voice.publisher.unavailable` notify other participants. The public publisher summary carries `{participantId, publicationId, status, micStatus, updatedAt}`. The room snapshot uses the same projection in `voiceSessions`. Only connected publishers expose a non-null publication ID for subscription. Retiring a publisher removes its receivers. Speaking detection is client-only.

Voice errors retain their stable code and request ID. For `UNAVAILABLE`, describe the known failure in safe language without provider details. A definitive track rejection without an offer can return `NOT_FOUND`. Replace only the affected stream after an uncertain SDP outcome. Voice frames allow up to 65,536 UTF-8 bytes for SDP. See [VOICE.md](../specs/VOICE.md) for provider and recovery semantics.

## Connection lifecycle (106)

One WS per application instance per room. Reconnect once per second within the configured grace period with the existing JWT, waiting one second after the previous attempt closes or fails before starting another. Keep a pending attempt open until it receives the first snapshot or closes/errors; do not replace it with a concurrent attempt. The overall admission expiry and reconnect grace deadline bound a pending attempt. On a page refresh, revalidate a stored admission with `GET /api/rooms/:roomId/membership` before reconnecting; definitive rejection clears it and transient failure keeps normal recovery. Application command timeouts are independent. Wait for snapshot before sending room requests. Configurable request timeout; reject pending requests on disconnect; no automatic replay, feature-specific recovery. Chat retry retains clientMessageId. Process messages in arrival order per connection. Malformed messages receive structured errors without closing. No application heartbeat in v1; silent failures may delay detection and grace period start.

## Shared definitions (107)

Zod schemas in `src/shared/contracts/` for HTTP, WS and shared domain types; infer TypeScript types. Validate incoming requests/messages server-side and incoming responses/events client-side. Reject unknown types. Database models separate; explicitly map public fields. No OpenAPI, AsyncAPI or generated clients in v1.

## Deferred details

Provider and release verification remains tracked in [OPEN_QUESTIONS.md](../planning/OPEN_QUESTIONS.md). The application uses strict schemas in `src/shared/contracts`. Leave and terminate requests and acknowledgements carry empty payload objects. Request IDs have 1–128 characters. M1 lifecycle requests are limited to 4096 UTF-8 bytes. The client uses the configured request timeout and rejects pending requests on disconnection.

HTTP errors use INVALID_INPUT (400), UNAUTHORIZED (401), CHALLENGE_FAILED or FORBIDDEN (403), NOT_FOUND or ROOM_UNAVAILABLE (404), ROOM_FULL or NAME_TAKEN (409), and UNAVAILABLE (503). Malformed socket requests receive INVALID_INPUT with a valid request ID when available. Unauthorized termination receives FORBIDDEN.

## Client errors (OQ-19)

`POST /api/client-errors` accepts same-origin JSON up to 4096 bytes before or after admission. The client sends no credentials. [The shared schema](../../src/shared/contracts/client-errors.ts) defines the UUID, operation, platform, browser, optional HTTP status and original allowlisted fields in `rawError`. A successful insert or duplicate returns 204. Errors use the standard HTTP envelope. A failed report never triggers another report.

## Diagnostics and totals (OQ-21)

- `GET /api/metrics` returns only nonnegative integer totals `roomsCreated`, `videosPlayed` and `usersJoined`. Successful responses are public for 300 seconds. No per-room or daily breakdown is exposed.
- `POST /api/client-errors` also accepts an optional `roomId` UUID. Only actionable failures are stored. A valid filtered event returns 204.
- `POST /api/bug-reports` accepts up to 12 KiB of same-origin credential-free JSON with a v4 UUID `id`, browser and platform families, a nonblank description up to 2,000 characters, and optional v4 UUIDs `roomId` and `errorId`. A saved report or retry returns 204. Storage failure returns 503. Both POST routes reject unexpected fields, use server release, receipt time and optional edge country, and never return stored data.
