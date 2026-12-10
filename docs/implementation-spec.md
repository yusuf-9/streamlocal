# Streamlocal: product and technical implementation spec

Status: implementation draft for v0.1  
Last updated: 10 Dec 2026

This document combines the product contract in `concept.md` with the technical plan for implementing the application in a new project folder. It is intended to guide implementation from local development through production deployment.

## How to read this spec

- **[Decided]** means the product owner confirmed the behavior, including clarifications made after `concept.md` was drafted.
- **[Proposed]** means the behavior is a default carried forward from `concept.md`; keep it easy to change.
- **[Implementation]** describes the technical approach, not a new product requirement.
- **[Open]** is a decision that still needs product or technical validation.

When a proposed rule conflicts with a decided rule, the decided rule wins.

---

## 1. Product definition

Streamlocal is a browser watch party for a local video file. One host chooses a file from their computer. The host's browser extracts the selected tracks, segments the video without re-encoding it, and uploads the resulting media to private object storage. Other participants watch the uploaded segments through HLS while talking in a voice call and using room chat.

Only the host controls shared playback. Each viewer controls their own movie volume, subtitle visibility, microphone, and the local volume of each other participant.

### User-facing promise

> Watch your own video files together with friends, in original quality. Files up to 2 GB.

Do not claim support for every codec, 4K, remuxes, or arbitrary files. Compatibility depends on the browser decoder and the FFmpeg WebAssembly build. The product must reject unsupported media in clear language.

### Platform and access

- **[Decided]** Browser only. No account or installation for v0.1.
- **[Decided]** Cloudflare hosts the web application and provides the room, storage, and voice infrastructure.
- **[Decided]** A room link is an unlisted bearer invite. Anyone with the link can attempt to join until the room expires or is full.
- **[Open]** Whether users can enter a short room code, or can join only through the link. The initial implementation should use an unguessable generated room ID in the URL.

---

## 2. Product rules

### Roles and permissions

| Capability                                                 | Host | Viewer |
| ---------------------------------------------------------- | ---: | -----: |
| Load or replace the video                                  |  Yes |     No |
| Choose one audio track and an optional text subtitle track |  Yes |     No |
| Play, pause, and seek shared playback                      |  Yes |     No |
| Mute/unmute own microphone                                 |  Yes |    Yes |
| Adjust movie volume locally                                |  Yes |    Yes |
| Adjust each remote participant's voice volume locally      |  Yes |    Yes |
| Toggle subtitles locally                                   |  Yes |    Yes |
| Send text chat                                             |  Yes |    Yes |
| Mute or remove another participant                         |   No |     No |

- **[Decided]** One video per room at a time.
- **[Decided]** Only the host controls shared playback.
- **[Decided]** The host chooses exactly one audio track and either one text subtitle track or no subtitles.
- **[Decided]** Viewers choose subtitle visibility locally; that choice does not alter anyone else's playback.
- **[Decided]** No participant moderation controls are included in v0.1.

### Hard limits

All values must live in validated Worker configuration, not be duplicated as constants in the UI and server.

| Limit                                                   |                   v0.1 value | Status   |
| ------------------------------------------------------- | ---------------------------: | -------- |
| Participants, including disconnected grace reservations |                           12 | Decided  |
| Input file size                                         |                2 GiB maximum | Decided  |
| Room, video, and chat expiry                            | 24 hours after room creation | Decided  |
| Initial uploaded buffer before automatic playback       |              About 2 minutes | Decided  |
| Unexpected participant reconnect grace                  |                    2 minutes | Decided  |
| Minimum uploaded buffer before a global upload wait     |          About 20–30 seconds | Proposed |
| Buffer to refill before global playback resumes         |              About 2 minutes | Proposed |
| Chat message length and message rate                    |                 To configure | Proposed |
| Room create/join rate limits                            |                 To configure | Proposed |

### Landing page and room entry

1. Landing page explains local-file streaming, voice, the 2 GiB limit, and 24-hour deletion.
2. Creating a room asks for a display name and passes a bot check before creating a Durable Object room.
3. The host is placed in the room as the first participant and receives a copyable invite link.
4. A viewer opens a room link, enters a display name, and sees a join screen with a mic level meter, an explicit live-mic notice, and a headphone recommendation.
5. A user gesture joins the room and initializes audio playback. The microphone starts unmuted when permission is available.
6. If microphone access is denied or unavailable, the user remains in the room as a listener and hears the call. They see instructions for enabling the microphone.
7. A full or expired room has a specific screen and a useful next action.
8. **[Proposed]** Duplicate display names receive a stable visible suffix, for example `Sam 2`.

### Voice

- **[Decided]** All participants are in the room voice call; listener mode still receives the call.
- **[Decided]** Participants join unmuted when the microphone is available, and can mute themselves at any time.
- **[Proposed]** Enable echo cancellation, noise suppression, and automatic gain control by default.
- **[Proposed]** Show speaking and muted states. Per-person voice volume is local to the listener.
- **[Implementation]** Use Cloudflare Realtime SFU; do not build a peer-to-peer mesh. The existing voice prototype uses one publication and separate receive sessions. The final integration must validate 12 participants and use batched multi-track receive sessions where supported, instead of assuming the prototype's 8-person/separate-receiver design will scale. A Realtime SFU session can carry multiple tracks, but the project must validate current per-session track limits and mutation ordering before choosing its exact negotiation strategy. [Realtime sessions and tracks](https://developers.cloudflare.com/realtime/sfu/concepts/sessions-tracks/) and [Realtime SFU limits](https://developers.cloudflare.com/realtime/sfu/platform/limits/).
- **[Implementation]** The Worker retains the SFU App Secret. The browser only receives the session descriptions and identifiers required to connect. The Worker mints short-lived TURN credentials when the participant joins or needs a fresh ICE session; the TURN key remains server-side. [TURN credential flow](https://developers.cloudflare.com/realtime/turn/generate-credentials/).

### Video processing and upload

1. The host chooses a local file. The client rejects files over 2 GiB before probing or processing.
2. FFmpeg WebAssembly probes available tracks. Unsupported or image-based subtitles are displayed as unavailable with a reason.
3. The host selects one video track, one audio track, and optionally one text subtitle track.
4. FFmpeg uses stream copy for video and audio and produces fragmented MP4 HLS output. Video is not re-encoded. The selected text subtitles are extracted separately as WebVTT and are not burned into the video.
5. The Worker creates a video record and issues short-lived signed R2 `PUT` URLs for specific objects. The browser sends segment bytes directly to the private R2 bucket.
6. The browser reports the playlist/progress to the room coordinator. Once the initial buffer is uploaded, playback begins for everyone automatically.
7. Upload and playback continue concurrently. New segments extend the in-progress playlist. This playlist update is required for HLS to discover newly uploaded segments; it is independent of signed URL rotation.
8. After the upload completes, the final HLS playlist gets `#EXT-X-ENDLIST` and the room records the video as complete.
9. **[Proposed]** Show uploaded-through time, upload speed, and a warning when upload rate is below estimated media bitrate.
10. **[Proposed]** A new host upload replaces the old video. Delete the old R2 prefix when replacement is accepted, and make the transition clear to viewers.
11. **[Proposed]** Warn before navigation when upload is active, while recognizing that browsers cannot guarantee a leave prompt.

#### Required progressive-processing spike

The owner has verified track selection, subtitle extraction/playback, and private R2 redirect access in `cloudflare-starter`. The current browser prototype still needs a production-focused upload refactor: it segments the selected input before uploading all outputs, while the product requires playback to begin when only about two minutes have uploaded. The new implementation must not keep a 2 GiB input plus all generated output segments duplicated in WASM/browser memory.

Before completing the room upload UX, prove a bounded-memory flow that makes completed HLS segments available to the uploader while processing continues. Record how FFmpeg WebAssembly output is exposed, how much memory is used, how segment durations/manifest entries are tracked, and how cancellation/retry works. If the available FFmpeg interface cannot expose outputs incrementally, evaluate a supported chunked processing strategy and test timestamp/keyframe continuity before adopting it. Do not claim automatic two-minute startup until this spike works with representative files.

For an interrupted upload, persist an upload manifest and deterministic segment names. On resume, verify which objects exist in R2 and upload only missing objects. A host may need to reselect the same file after a page reload; validate identity using file metadata plus a content fingerprint. If FFmpeg must run again, skip the already-confirmed objects. Resume after a closed tab is best effort and does not restore the host role if the host's departure was observed as an explicit leave.

### Playback and synchronization

- The Worker serves a private room playlist at a stable same-origin path. The playlist contains stable same-origin media paths for init data, segments, and subtitle VTT, never expiring R2 URLs.
- On each playlist/segment request, the Worker validates the participant's room session and room expiry. For media objects, it returns a redirect to a short-lived signed R2 GET URL. Segment bytes transfer directly from R2 to the browser.
- R2 public access remains disabled. Signed URLs are bearer credentials while valid, so keep their lifetime short and do not log the query string.
- The per-video redirect and subtitle behavior has been verified in the prototype. The room implementation replaces the POC's per-video cookie with a per-participant room session.
- Configure R2 CORS for the deployed application origin and development origin, `GET`/`PUT`, and only the headers needed for signed requests. Signed URLs use the R2 S3 API domain. [R2 presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/) and [R2 CORS](https://developers.cloudflare.com/r2/buckets/cors/).
- **[Decided]** If a viewer stalls, only their player pauses; other participants keep playing. Once buffered, the viewer catches up to the current host position.
- **[Proposed]** Small drift is corrected quietly; large drift is corrected with a seek. Provide manual Resync and Rewind 30s controls.
- **[Proposed]** Host seeking cannot go beyond the uploaded-through time.
- **[Proposed]** If available video ahead drops below the configured low watermark, the room enters `waiting-for-upload`, pauses everyone, and resumes only when the refill target is available.
- **[Proposed]** The host sees non-blocking individual buffering states; buffering by one viewer does not pause the room.

### Text chat

- **[Decided]** Text chat exists in the room, and late/returning participants can read the room's history until expiry.
- **[Proposed]** Text only. No edits, deletions, reactions, files, or images.
- **[Implementation]** Store bounded messages in the room Durable Object SQLite storage. Validate/trim names and text on the server; escape/render text as text, never HTML. Enforce per-participant message length and rate limits in the room coordinator.
- **[Implementation]** The current chat defaults are 2,000 Unicode code points per message, 5 messages per participant per 10 seconds, a 50-message history page, and a rolling 500-message room history. Configure length and rate values with `CHAT_MAX_LENGTH`, `CHAT_RATE_LIMIT_COUNT`, and `CHAT_RATE_LIMIT_WINDOW_SECONDS`.
- The room UI states that chat history is retained until the room expires.

### Departure, reconnect, succession, and expiry

- **[Decided]** Room expiry is exactly 24 hours after `createdAt`; upload completion and activity do not extend it.
- **[Decided]** An unexpected WebSocket or voice disconnect reserves the participant's membership for two minutes so they can reconnect as the same participant. Their reserved slot counts toward capacity.
- **[Decided]** An explicit in-app Leave is immediate and bypasses reconnect grace.
- **[Decided]** Closing a tab should count as immediate departure, including for the host. The client sends a best-effort departure signal on `pagehide`/unload; if the server observes it, it removes the participant immediately.
- **[Technical limitation]** Browsers cannot guarantee delivery of a close signal when a tab/process is killed, and a server cannot always distinguish that from a network loss. A tab close may therefore be observed as an unexpected disconnect and receive the two-minute grace. Refreshes and page transitions can also emit lifecycle signals. Implement the best-effort behavior and document/test it; do not promise perfect tab-close detection.
- **[Decided]** After the host's reconnect window expires, promote the longest-present eligible participant. The original host does not regain host role after a later return. No manual host transfer in v0.1.
- **[Decided]** If the host departs before upload completion, pause the room and retain upload state for the same two-minute reconnect window. If the host reconnects, continue/resume upload if possible. If the deadline expires, delete the partial video, clear the room's video state, and promote the longest-present remaining participant.
- **[Proposed]** After all participants leave, retain room state/video/chat through the original expiry. The first participant to join a room with no host becomes host. Restore the last shared playback position.
- At expiry, all room APIs and media requests immediately reject access. A cleanup task deletes the R2 room prefix and room chat/media data. Keep only the minimum expired-room marker needed to show the expired-link screen, or return an equivalent expired response based on the room ID.

---

## 3. Cloudflare service map

| Service                              | Responsibility                                                                                                                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Workers                              | Static asset entry point, HTTP APIs, authentication, rate limiting, Turnstile verification, R2 upload signing, media authorization/redirects, and server-side validation.      |
| Durable Objects (SQLite-backed)      | One authoritative coordinator per room: state, WebSockets, participant presence, host succession, playback, upload manifest, chat, reconnect deadlines, and room expiry alarm. |
| R2 private bucket                    | HLS init data, media segments, WebVTT subtitle, and playlists, partitioned by room/video prefix. No public bucket access.                                                      |
| Cloudflare Realtime SFU              | WebRTC voice forwarding for authorized room participants.                                                                                                                      |
| Cloudflare Realtime TURN             | Short-lived ICE relay credentials for restrictive client networks.                                                                                                             |
| Turnstile                            | Bot challenge before room creation and other expensive actions selected by product policy. Server verifies each challenge token.                                               |
| Worker rate limiting / edge controls | IP-based controls for room creation, join attempts, and other abuse-prone endpoints. Room-scoped message limits are also enforced by the Durable Object.                       |
| Cron Trigger or Durable Object alarm | Expiry cleanup and retry of R2 prefix deletion. The expiry check itself is synchronous on requests and never waits for cleanup.                                                |

Use a SQLite-backed Durable Object class for new rooms, with `state.storage.sql` for relational room data and alarms for durable deadlines. Use the Hibernation WebSocket API so idle room sockets need not keep the JavaScript object active; rehydrate all needed state from storage/serialized socket attachments. [SQLite-backed DO storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) and [DO WebSocket hibernation](https://developers.cloudflare.com/durable-objects/best-practices/websockets/).

R2 is the only required object store. D1, Queues, Workflows, Stream, and a separate SQL database are not required for v0.1. Add a service only when a concrete workload needs it.

---

## 4. Codebase layout

Create a new folder (suggested name: `streamlocal-app`) with a single deployable Worker and a Vite/React/TypeScript client. Keep `cloudflare-starter` and `voice-conference-prototype` as references; do not build the final product by accumulating product features into either prototype.

```text
streamlocal-app/
  src/
    app/
      routes/                 # landing, room join, room, expired
      providers/              # room session and connection lifecycle
    features/
      create-room/             # Turnstile widget and create flow
      room/                    # participant roster, host controls, room state
      upload/                  # file validation, FFmpeg adapter, resume flow
      playback/                # HLS player, synchronization, buffering, VTT
      voice/                   # mic capture, Realtime SFU client, local mixing
      chat/                    # history, composer, live messages
    components/                # shared UI primitives
    lib/
      api/                     # typed HTTP client
      socket/                  # versioned WebSocket protocol and reconnect
      config/                  # client-visible limits and feature switches
      media/                   # HLS URL/player helpers
    types/                     # shared wire and domain types
  worker/
    index.ts                   # route table and static asset fallback
    api/
      rooms.ts                 # create, snapshot, join, leave/session
      uploads.ts               # initialize, sign objects, report, complete
      media.ts                 # auth, playlist reads, signed redirect
      chat.ts                  # history pagination and send
      voice.ts                 # TURN credentials and SFU proxy operations
      validation.ts            # schema validation, limits, errors
    rooms/
      Room.ts                  # SQLite Durable Object entry and WebSocket events
      schema.sql               # migrations for room, participant, video, chat
      state.ts                 # domain transitions and authorization rules
      protocol.ts              # client/server WebSocket schemas
    storage/
      r2.ts                    # scoped object keys, signed URLs, existence checks, deletion
      signer.ts                # R2 S3 SigV4 helper or maintained compatible library
    services/
      realtime-sfu.ts          # Cloudflare Realtime API wrapper
      turn.ts                  # short-lived TURN credentials
      turnstile.ts             # challenge verification
      limits.ts                # config and rate-limit helpers
    config.ts                  # validated server configuration
  migrations/                  # DO class migrations / SQL schema versions
  wrangler.jsonc
  vite.config.ts
  package.json
```

Keep the shared protocol/types imported by both Worker and client where the build configuration permits. Validate every external input at the Worker boundary. The Durable Object is the authority for state transitions; client state is a rendered projection plus local-only controls.

---

## 5. Persistent data and object naming

### Durable Object SQLite model

Minimum logical records:

```text
Room
  id, created_at, expires_at, status, host_participant_id,
  playback_state, playback_position, playback_updated_at,
  playback_version, upload_wait_state

Participant
  id, room_id, display_name, joined_at, last_seen_at,
  presence (active | reconnecting), disconnected_at,
  role, muted, can_publish_audio, publisher_session_id,
  microphone_track_name, reconnect_deadline

Video
  id, room_id, status, original_name, input_size, duration,
  selected_audio_stream, selected_subtitle_stream,
  subtitle_available, uploaded_through, segment_count,
  upload_manifest_version, created_at, completed_at

VideoSegment
  video_id, sequence, object_name, duration, start_time,
  byte_size, upload_state

ChatMessage
  id, room_id, participant_id, display_name_snapshot,
  text, created_at
```

Use transactions for host changes, membership changes, and playback transitions that must update more than one record. Index chat by `(room_id, created_at, id)` and segment rows by `(video_id, sequence)`. Paginate chat history. The participant's first join time is stable across reconnects and is used for longest-present succession.

### R2 object layout

```text
rooms/{roomId}/videos/{videoId}/init.mp4
rooms/{roomId}/videos/{videoId}/seg_000.m4s
rooms/{roomId}/videos/{videoId}/seg_001.m4s
rooms/{roomId}/videos/{videoId}/captions.vtt     # optional
rooms/{roomId}/videos/{videoId}/live.m3u8
rooms/{roomId}/videos/{videoId}/playlist.m3u8    # final VOD playlist
```

Object names are generated by the server and accepted from a strict allowlist. Never accept an arbitrary bucket key or prefix from a client. Signed PUT URLs grant access to one object and one method for a limited time. Mint URLs in bounded batches instead of returning thousands of URLs in one response.

### Session and authorization model

1. Room ID is a cryptographically random UUID or equivalent high-entropy identifier.
2. The room link is an invite, not the media credential itself.
3. After a successful join, Worker issues a signed participant JWT (HS256 via `jose`) bound to the room and participant IDs and expiring with the room. The browser keeps it in tab-scoped `sessionStorage`, so a refresh restores the same participant while an invite opened in a new tab joins as a new participant.
4. Every API, WebSocket upgrade, playlist read, upload mutation, and media redirect checks room existence, `expires_at`, and participant authorization. REST requests carry the token in `Authorization: Bearer …`; the WebSocket handshake carries it in the `access_token` query parameter.
5. For segment requests, Worker validates the participant token, finds the segment in the room's manifest, signs a short-lived R2 GET URL, and returns a no-store redirect. Browser fetches the segment directly from the private R2 S3 endpoint. Keep the signature lifetime configurable and short (the POC uses 90 seconds).
6. Playlists contain stable same-origin Worker paths only. A playlist may be updated as segments become available, but it is not periodically rewritten to refresh storage credentials.
7. Do not log participant tokens (including Authorization headers, WebSocket `access_token` values, and media query strings), Turnstile tokens, SFU secrets, TURN keys, or signed URL query strings.

The POC's per-video cookie is intentionally replaced by per-participant room authorization. A shared credential must not be copied into a playlist or exposed in a segment URL.

---

## 6. HTTP and WebSocket interface

All request and response bodies are versioned, validated JSON except media bodies and playlist text. API errors use stable machine codes plus readable messages.

### HTTP routes

| Method and path                                       | Purpose / authorization                                                                                                                                                                     |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /` and static assets                             | Landing page and SPA assets.                                                                                                                                                                |
| `GET /api/config/public`                              | Return the Turnstile site key and safe product limits used to render the entry flow.                                                                                                        |
| `POST /api/rooms`                                     | Verify Turnstile and rate limit; create room and host membership; return room ID/link and participant JWT.                                                                                  |
| `GET /api/rooms/:roomId`                              | Return room snapshot, participant roster, playback/video summary, server time, and expiry; requires active room session after join, with a limited pre-join room status response as needed. |
| `POST /api/rooms/:roomId/join`                        | Verify bot/rate policy, validate name/capacity/expiry, reserve or create participant identity, return snapshot, participant JWT, and voice setup details.                                   |
| `POST /api/rooms/:roomId/session/renew`               | Renew valid active participant session without changing participant identity and return a fresh JWT.                                                                                        |
| `POST /api/rooms/:roomId/turn-credentials`            | Return short-lived TURN ICE servers to an authorized participant.                                                                                                                           |
| `POST /api/rooms/:roomId/videos`                      | Host-only; create/replace upload record and validate size/track metadata.                                                                                                                   |
| `POST /api/rooms/:roomId/videos/:videoId/upload-urls` | Host-only; issue bounded signed PUT URLs for specific missing objects.                                                                                                                      |
| `POST /api/rooms/:roomId/videos/:videoId/progress`    | Host-only; validate segment order/metadata and update uploaded-through state and live playlist.                                                                                             |
| `POST /api/rooms/:roomId/videos/:videoId/complete`    | Host-only; mark complete and persist final VOD playlist.                                                                                                                                    |
| `GET /api/rooms/:roomId/chat?cursor=...`              | Return authorized paginated history.                                                                                                                                                        |
| `GET /media/:roomId/:videoId/:objectName`             | Validate participant and manifest, then redirect media requests to a short-lived signed R2 URL.                                                                                             |
| `GET /playlists/:roomId/:videoId/live.m3u8`           | Authorize and return current no-store playlist with stable media paths.                                                                                                                     |
| `GET /playlists/:roomId/:videoId/playlist.m3u8`       | Authorize and return completed playlist.                                                                                                                                                    |
| `GET /api/health`                                     | Health check with no sensitive configuration.                                                                                                                                               |

Worker routing should use explicit route parsing and method checks. Unknown API routes return JSON 404; the SPA fallback handles only non-API paths.

### Room WebSocket

Upgrade path: `/api/rooms/:roomId/socket`. Authenticate the room session before accepting the WebSocket. Use a versioned JSON protocol with schemas and a strict message-size limit.

Client messages:

```text
join / resume
playback:play
playback:pause
playback:seek(position)
upload:started / upload:progress / upload:complete / upload:failed
participant:mute(muted)
participant:leave
chat:send(text)
voice:publish-offer / voice:subscribe / voice:subscribe-answer
room:resync-request
```

Server messages:

```text
room:snapshot
participant:joined / participant:updated / participant:disconnected / participant:left
host:changed
playback:changed / playback:waiting-for-upload / playback:resumed
upload:progress / upload:host-disconnected
chat:message
voice:publish-answer / voice:subscribe-offer / voice:subscribe-ready
error(code, message)
```

Only allowlisted transitions are accepted. Host-only events are checked against `host_participant_id` in the Durable Object for every message. Viewer mute events update only that user's published mute state. Voice mute is also enforced on the local `MediaStreamTrack`; signaling state is for the participant list, not a security boundary.

The Worker/DO owns authoritative playback state. Store `position`, `playing`, `updatedAt`, and monotonically increasing `version`. When broadcasting a snapshot during play, compute the current playhead from the stored position plus elapsed server time. Clients use local clocks for smooth rendering and periodically reconcile against the server snapshot. Reject viewer playback commands.

---

## 7. Main flows in implementation order

### A. Create room

1. Client loads a Turnstile challenge only when the user submits Create Room.
2. Client sends challenge token and display name to `POST /api/rooms`.
3. Worker verifies token server-side, applies IP/edge rate limits, validates name, generates room ID, and calls the named Room Durable Object.
4. Room DO creates the room with `created_at` and `expires_at = created_at + 24h`, inserts host participant, sets expiry alarm, and returns a snapshot.
5. Worker issues the host's participant JWT and returns an invite URL.

### B. Join room

1. Client fetches a limited room status to distinguish expired/full before microphone permission.
2. User enters a display name and presses Join. The browser calls `getUserMedia` with echo cancellation/noise suppression/auto gain defaults. Permission denial continues in listener mode.
3. Worker verifies room expiry, Turnstile/rate policy, capacity, and participant identity. The Room DO serializes join, assigns unique visible name, and returns membership plus state.
4. Worker returns the participant JWT. Client stores it in tab-scoped storage, opens the authenticated WebSocket with `access_token`, sends `resume`/`join`, and handles the room snapshot.
5. Client fetches TURN credentials and negotiates SFU publish if a mic track exists; otherwise it subscribes as listener.
6. Existing participants are notified. Their audio subscriptions are updated. New participant starts at the current playback position and loads chat history.

### C. Load, process, and upload video

1. Host selects file. Check `file.size <= MAX_FILE_BYTES` immediately.
2. Probe streams in FFmpeg WASM. Present one video track, one audio track, and optional supported text subtitle track. Clearly explain unsupported codecs/subtitle types.
3. Host confirms track choices. Client sends metadata to the host-only create-video endpoint. Room transitions to `processing` and viewers see the upload state.
4. Process via the bounded-memory progressive strategy established by the implementation spike. Preserve video/audio bitstreams using stream copy. Extract selected subtitles to VTT separately.
5. For each produced segment, request a signed upload URL, PUT directly to R2, and report successful object metadata to the Worker. Use limited concurrency and retry with backoff; never mark an object uploaded before R2 confirms success.
6. When `init.mp4` and enough consecutive media segments are present to provide the configured startup buffer, Worker updates the stable live playlist and the room broadcasts readiness. HLS playback starts automatically.
7. As segments arrive, the browser reports object name, sequence, duration, and byte size. Worker validates the host, checks object existence in R2, commits it to the room manifest, and builds/writes the in-progress playlist from that manifest. The player refreshes the playlist and appends new HLS fragments.
8. On completion, persist final playlist and metadata, set `completed_at`, and continue playback without a source change.
9. For resume, the host reconnects within their grace window or retains host role on refresh, reselects the same file if needed, and asks the server for the missing object list. Reprocess if necessary, verify existing objects, upload only missing segments, and resume playlist progress.

The live playlist needs updates as new segments are appended. Segment URLs remain stable and authorization does not require playlist rewriting. Do not expose the R2 S3 access key or secret to the browser.

### D. Playback commands and drift

1. Host issues play/pause/seek through the WebSocket.
2. Room DO validates host identity and seek bound (`uploaded_through`), changes canonical state/version, and broadcasts it.
3. Clients apply shared state. Viewers cannot publish playback commands.
4. A viewer reports buffering/resume; only their player pauses. Once it can decode again, it seeks to the canonical host playhead.
5. If global uploaded headroom drops below low watermark, room enters `waiting-for-upload`; DO broadcasts pause and reason. Resume after refill target or according to configured policy.
6. Viewer local rewind/resync controls do not update shared playback state.

### E. Voice negotiation

1. Room DO tracks participant microphone publications and stable track names.
2. Client creates one publisher SFU session and publishes the microphone track. Worker mediates SFU API calls using server-side App Secret and returns SDP answers.
3. For incoming audio, negotiate subscriptions in the smallest supported number of receive sessions (prefer one receive session per participant with multiple remote audio tracks, subject to current SFU limits). Serialize mutations against a given SFU session.
4. Attach remote streams to audio elements or an AudioContext graph. Each participant has a local gain node for per-person volume. Local mic mute toggles its `MediaStreamTrack.enabled` and informs room state.
5. If mic capture fails, skip publish but keep receive subscriptions active.
6. On SFU failure, close stale sessions and rebuild publication/subscriptions. Refresh TURN credentials and perform ICE restart when appropriate.

The current prototype creates an independent receive session for every remote speaker and is capped at 8. Do not copy that limit into product configuration. Before release, demonstrate 12 participants, late join, mute, listener mode, reconnect, and browser/device combinations against the current Realtime quota/limits.

### F. Chat

1. Client sends `chat:send(text)` over the authorized WebSocket.
2. DO checks room expiry, membership, normalized length, and per-participant/IP rate budget.
3. DO assigns server timestamp/ID, inserts in SQLite, broadcasts a canonical message, and returns acknowledgment.
4. Joining clients fetch history in cursor pages, then apply live messages newer than the snapshot cursor without gaps/duplicates.

### G. Unexpected disconnect, explicit leave, and host succession

1. On unexpected socket or SFU disconnect, mark participant `reconnecting`, preserve their slot and host identity, and set a durable deadline 2 minutes from detection. Do not create multiple active sessions for one participant.
2. On reconnect with the same participant JWT, cancel deadline, reuse participant ID, restore state, and rebuild voice sessions if needed.
3. On explicit Leave, process immediate participant removal. If host, promote the longest-present eligible active participant.
4. On best-effort pagehide signal, process as immediate leave. If no signal reaches the server, the normal unexpected disconnect grace is applied.
5. When a host's 2-minute deadline expires during upload, discard partial video objects and reset video state before promoting another host. After upload completion, promote the next host and leave the completed media intact.
6. If no participants remain, retain the room until fixed expiry. First rejoiner becomes host only if no host remains.

All deadlines are persisted. A DO restart/hibernation must not restart or lose a grace period.

### H. Expire and delete

1. Every API, WebSocket upgrade/message, playlist, signed redirect, and upload mutation compares server time with `expires_at`.
2. At expiry, immediately reject requests and close connected sockets with an expired-room error.
3. The room's Durable Object alarm lists/deletes all objects below `rooms/{roomId}/` in bounded pages, retries failures, and marks cleanup progress. Operations are idempotent.
4. Delete participant, video manifest, and chat records. Retain only a minimal expiration marker if required for the expired link page.
5. Cleanup timing does not affect access denial. A Cron Trigger is optional for operational reconciliation only if a room index is added; a cron job alone cannot discover every named Durable Object.

---

## 8. Abuse controls, privacy, and failure handling

### Abuse controls

- Verify Turnstile tokens server-side for room creation and other expensive actions selected by the product. Never trust a client-side “passed” flag.
- Apply rate controls to create-room, join, upload initialization, TURN credential issuance, and chat.
- Enforce file size, number of participants, one active video, allowed object names, number/size of manifest entries, and message limits at the Worker/DO boundary.
- Use unguessable room IDs, per-participant sessions, private R2, short-lived upload/download URLs, and strict no-store responses for private playlists.
- Provide a terms link, report route/contact, and owner-side manual room deletion path before public launch (exact workflow open).
- Avoid logging user chat or media URLs with signed query strings. Keep operational logs to room IDs truncated or keyed IDs, event codes, timing, and errors.

### Required error states

| Failure                          | Required behavior                                                                                  |
| -------------------------------- | -------------------------------------------------------------------------------------------------- |
| File exceeds 2 GiB               | Reject before FFmpeg starts; show actual and allowed size.                                         |
| Unsupported input/codec          | Plain-language error and allow another selection.                                                  |
| No selectable audio              | Explain the input is unsupported for this version.                                                 |
| Image subtitle                   | Show unavailable reason; do not silently burn it in.                                               |
| Subtitle conversion fails        | Continue only if user chooses no subtitles or another supported track.                             |
| Mic denied/unavailable           | Join as listener; show permission help.                                                            |
| Room full                        | Explain 12 participant cap and retry later.                                                        |
| Room expired                     | Expired screen; create-room action.                                                                |
| Upload fails                     | Retry affected object; preserve confirmed progress and show host-only details.                     |
| Host disconnects during upload   | Visible two-minute timer; resume or clear partial video on deadline.                               |
| One viewer stalls                | Pause that viewer only; resync when buffered.                                                      |
| Global upload headroom falls low | Pause all with waiting message; resume at refill policy.                                           |
| Media token/session invalid      | Refresh session if valid participant; otherwise return to room join. Never fall back to public R2. |
| Signed R2 GET expires/fails      | Retry through stable Worker URL to obtain a fresh redirect.                                        |
| Turnstile fails                  | Explain and allow retry.                                                                           |

---

## 9. Configuration and secrets

Worker secrets (separate per environment):

```text
REALTIME_SFU_APP_ID
REALTIME_SFU_APP_SECRET
REALTIME_TURN_KEY_ID
REALTIME_TURN_KEY_SECRET
R2_ACCOUNT_ID
R2_ACCESS_KEY_ID
R2_SECRET_ACCESS_KEY
MEDIA_SESSION_SECRET
TURNSTILE_SECRET_KEY
```

Public/client configuration:

```text
TURNSTILE_SITE_KEY
MAX_PARTICIPANTS=12
MAX_UPLOAD_BYTES=2147483648
ROOM_TTL_SECONDS=86400
RECONNECT_GRACE_SECONDS=120
UPLOAD_START_BUFFER_SECONDS=120
UPLOAD_LOW_WATERMARK_SECONDS=25
UPLOAD_RESUME_BUFFER_SECONDS=120
SIGNED_MEDIA_URL_TTL_SECONDS=90
```

Validate server configuration at startup. Expose only safe limits and Turnstile site key to the browser. Do not place secrets in `wrangler.jsonc`, client bundles, or checked-in `.dev.vars`.

---

## 10. Development, deployment, and observability

### Local development

- Use one Worker/Vite setup with local Workers, SQLite Durable Objects, and R2 remote binding only where needed for the media flow.
- Keep local secrets in ignored `.dev.vars`; create an example file listing variable names only.
- Use separate Cloudflare Realtime SFU apps and R2 buckets for development/staging and production.
- Configure R2 CORS for local and deployed origins, with public bucket access disabled.
- Support a local development mode with fake voice/media services only for UI work; do not let fake mode appear in production.

### Deployment

1. Create dev and production Realtime SFU apps and TURN keys.
2. Create private R2 bucket(s), scoped API tokens, and CORS rules.
3. Configure Turnstile site/secret keys and Worker secrets.
4. Deploy Worker static assets, Durable Object class and migrations, R2 binding, and expiry alarm/scheduled cleanup.
5. Verify production `JWT_SECRET` is set as a Worker secret, tokens are short-lived and room-bound, and media routes stay same-origin.
6. Confirm R2 public development URL/custom-domain access is disabled.
7. Test from at least two networks and browsers for audio, HLS redirects, subtitles, and expiry.

### Operational signals

Record privacy-safe counters/timings for room creation/join failures, participant count, SFU negotiation failures, upload throughput and retry counts, playlist progression, buffering durations, signed redirect failures, cleanup attempts, and room expiry lag. Do not log media contents, participant tokens, stable participant credentials, or signed URL query strings.

---

## 11. Verification and release criteria

The implementation is ready for v0.1 only when the following flows are verified in real browsers with a deployed private R2 bucket and Realtime SFU:

- Host creates room, copies link, viewer joins with only a name, and room rejects a 13th participant.
- Room and host survive a page refresh; reconnect within two minutes reclaims membership and host role.
- Explicit Leave is immediate; unexpected disconnect uses a durable two-minute grace; expired grace triggers host succession.
- Tab-close best-effort signaling behavior is exercised, with observed browser-specific limitations recorded.
- Mic joins unmuted by default, mute/unmute works, listener mode hears the room, remote audio is independently adjustable, and 12 participants work.
- Host loads a file at/below 2 GiB, rejects larger files immediately, selects audio and optional text subtitle, and video is stream-copied without re-encoding.
- Progressive processing/upload starts playback at the configured buffer without retaining all 2 GiB of generated media in memory.
- HLS playlist uses stable same-origin paths. R2 public access is off. Unauthorized request to stable media URL is denied; authorized request redirects to short-lived R2 URL; the media body is delivered directly from R2.
- Subtitle VTT works in local and remote playback and each participant's toggle is local.
- Host-only play/pause/seek are enforced server-side. Viewer drift, buffering isolation, uploaded seek bound, and global upload-wait behavior work.
- Chat appears live, history loads for late joiners, and rate/length limits are enforced.
- At the exact 24-hour boundary all APIs/media fail closed; cleanup removes all room R2 keys and chat/media state; expired URL shows the expired page.
- Turnstile and rate limits cover expensive actions and do not block normal retries.

---

## 12. Known risks and unresolved choices

### Known risks

1. **Voice scale:** the prototype is capped at eight and has many independent receive sessions. Validate the supported receive topology and quotas at 12 before adopting it.
2. **Progressive FFmpeg output:** current POC demonstrates segmentation and upload, but the final requirement is concurrent processing/upload with bounded memory. This is the most important pipeline spike.
3. **Open rooms without moderation:** a disruptive participant cannot be removed in v0.1. Local mute or leaving are the only remedies.
4. **2 GiB limit:** many common files exceed it; communicate the limit honestly.
5. **Browser differences:** HLS playback, WebVTT, cookies on redirect chains, and tab lifecycle signals vary. Maintain a supported-browser matrix.
6. **Anonymous uploads:** enforce private storage, hard limits, expiry cleanup, rate control, terms, and reporting path.
7. **Upload bandwidth:** a slow host connection can fall behind video bitrate; buffering policy reduces but cannot eliminate this.

### Open product decisions

1. Can users enter a room code, or only follow an invite URL?
2. Exact message length/rate and room creation/join rates.
3. Landing page copy, demo, and screenshots.
4. Whether display names are remembered after a browser session ends.
5. Exact user-facing behavior when replacing an active video.
6. Report/abuse escalation and owner manual deletion workflow.
7. Final supported browser/device matrix and wording for codecs the pipeline cannot play.

### Open technical validations

1. Progressive FFmpeg WASM output mechanism and peak memory on representative 2 GiB inputs.
2. Cloudflare Realtime receive session topology and limits for twelve microphones, including renegotiation ordering.
3. HLS.js and native HLS redirect, Range, cookie, and R2 CORS behavior across target browsers.
4. Reliable retry/resume semantics for partially uploaded segments and a file fingerprint that balances correctness with processing time.
5. Durable Object alarms plus cleanup retry strategy for large segment prefixes.
