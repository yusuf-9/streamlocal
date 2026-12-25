# Data modelling specification

Decisions 86–95 — Watch Party

## Conventions (86)

Each room owns an isolated Durable Object SQLite database. Use plural table names (except the confirmed `room_playback` name), snake_case columns, UUID v4 IDs as TEXT, Unix millisecond timestamps as INTEGER, seconds as REAL, booleans as INTEGER (0/1), and TEXT enums with CHECK constraints. Columns are NOT NULL unless explicitly nullable. Use foreign keys and direct SQL through the Durable Object SQLite API, without an ORM or query builder. Version schema migrations and execute them transactionally on initialization when necessary. A lookup without an existing schema is read-only. First creation runs migrations and writes the initial room in one transaction. After all cleanup work succeeds, remove the entire SQLite database and alarm using Durable Object storage.deleteAll().

## Rooms and participants (87)

| rooms column        | Type    | Constraint                  |
| ------------------- | ------- | --------------------------- |
| id                  | TEXT    | PK                          |
| name                | TEXT    | Required room title         |
| status              | TEXT    | ACTIVE, TERMINATING         |
| created_at          | INTEGER |                             |
| expires_at          | INTEGER |                             |
| host_participant_id | TEXT    | Nullable FK participants.id |

Exactly one room record during its active lifetime.

| participants column | Type    | Constraint                    |
| ------------------- | ------- | ----------------------------- |
| id                  | TEXT    | PK                            |
| room_id             | TEXT    | FK rooms.id                   |
| display_name        | TEXT    |                               |
| status              | TEXT    | CONNECTED, DISCONNECTED, LEFT |
| joined_at           | INTEGER |                               |
| disconnected_at     | INTEGER | Nullable                      |
| left_at             | INTEGER | Nullable                      |

Enforce case-insensitive active name uniqueness during atomic admission using Unicode-aware case folding in application code; no normalized-name column. Retain departed participants for chat attribution. Host role is derived from the room host pointer. Derive reconnection deadlines from disconnected_at. Index (status, disconnected_at). Do not store JWTs, IP addresses or fingerprints.

## Chat (88)

| chat_messages column | Type    | Constraint         |
| -------------------- | ------- | ------------------ |
| id                   | TEXT    | PK                 |
| participant_id       | TEXT    | FK participants.id |
| client_message_id    | TEXT    |                    |
| body                 | TEXT    |                    |
| created_at           | INTEGER |                    |

Unique (participant_id, client_message_id) for idempotency. Index chronological retrieval by created_at with id as deterministic tie-breaker. Join participant for display name. Messages immutable; delivery status client-only. System notifications not persisted. Delete on termination.

## Videos (89)

| videos column              | Type    | Constraint                                        |
| -------------------------- | ------- | ------------------------------------------------- |
| id                         | TEXT    | PK                                                |
| room_id                    | TEXT    | FK rooms.id                                       |
| status                     | TEXT    | ACTIVE or DISCARDING                              |
| discarded_at               | INTEGER | Nullable retirement time                          |
| filename                   | TEXT    |                                                   |
| file_size_bytes            | INTEGER |                                                   |
| duration_seconds           | REAL    |                                                   |
| width                      | INTEGER |                                                   |
| height                     | INTEGER |                                                   |
| frame_rate                 | REAL    |                                                   |
| video_codec                | TEXT    |                                                   |
| audio_codec                | TEXT    | Nullable                                          |
| has_subtitles              | INTEGER | Boolean                                           |
| availability               | TEXT    | UNAVAILABLE, PARTIALLY_AVAILABLE, FULLY_AVAILABLE |
| available_duration_seconds | REAL    | Default 0                                         |
| created_at                 | INTEGER |                                                   |

A partial unique index on room_id for ACTIVE videos allows at most one active video. Each discarded video remains until its own deletion succeeds. Source metadata is immutable. Derive playlist URLs from IDs. Never persist presigned URLs. Upload lifecycle separate. Delete incomplete video record after discard cleanup.

## Uploads (90)

| uploads column    | Type    | Constraint                                                |
| ----------------- | ------- | --------------------------------------------------------- |
| id                | TEXT    | PK                                                        |
| video_id          | TEXT    | Unique FK videos.id                                       |
| participant_id    | TEXT    | FK participants.id                                        |
| status            | TEXT    | PROCESSING, UPLOADING, INTERRUPTED, COMPLETED, DISCARDING |
| total_segments    | INTEGER | Nullable until known                                      |
| uploaded_segments | INTEGER | Default 0                                                 |
| created_at        | INTEGER |                                                           |
| updated_at        | INTEGER |                                                           |
| completed_at      | INTEGER | Nullable                                                  |
| start_id          | TEXT    | Nullable for existing rows                                |
| sweep_at          | INTEGER | Nullable durable R2 cleanup deadline                      |

Exactly one upload per video. Retain retired start IDs in retired_upload_starts until the room is purged so replaying an old request after cleanup cannot create a new video. Ownership immutable. Persist aggregate segment counters and the idempotency ID for upload start. Individual object statuses remain in client memory. Progress is uploaded_segments / total_segments × 100, indeterminate until total known. Generate presigned URLs on demand. Trust authorized completion per decision 115. The sweep deadline survives eviction and covers outstanding upload grants. Delete upload and video together after successful discard cleanup.

## Room playback (91)

| room_playback column | Type    | Constraint                   |
| -------------------- | ------- | ---------------------------- |
| room_id              | TEXT    | PK, FK rooms.id              |
| video_id             | TEXT    | Nullable FK videos.id        |
| status               | TEXT    | IDLE, PLAYING, PAUSED, ENDED |
| position_seconds     | REAL    | Default 0                    |
| updated_at           | INTEGER |                              |

Initialize one record on room creation. Persist host commands, host reassignment and periodic host position updates. PLAYING position is stored position plus elapsed seconds, capped at available duration. Individual playback positions and buffering states are transient. Discard clears video_id, resets to IDLE and zero, and clears participant reports. No event history.

## Voice sessions (92)

Room schema version 6 stores each active peer once in `voice_media_sessions`.

| Column               | Type    | Constraint                                                                       |
| -------------------- | ------- | -------------------------------------------------------------------------------- |
| id                   | TEXT    | Server-assigned UUID primary key, used as publication or subscription ID         |
| participant_id       | TEXT    | Owner, FK participants.id                                                        |
| type                 | TEXT    | PUBLISHER or SUBSCRIBER                                                          |
| publisher_session_id | TEXT    | Subscriber only, FK voice_media_sessions.id                                      |
| sfu_session_id       | TEXT    | Private Cloudflare session ID                                                    |
| mid                  | TEXT    | Nullable until assigned, scoped to the SFU session                               |
| status               | TEXT    | SESSION_CREATED, ALLOCATING, AWAITING_ANSWER, ANSWERING, CONNECTING or CONNECTED |
| mic_status           | TEXT    | Publisher only, UNAVAILABLE, MUTED or UNMUTED                                    |
| updated_at           | INTEGER | Last change                                                                      |

A partial unique index permits one publisher per owner. Each listener can have one receiving row per publisher session, even without a publishing row of their own. The server validates the referenced publisher and derives the sender from the socket. The offer and answer phases record pending provider operations. The connected transition identifies the exact attempt. Derive the public summary from the publisher row. Keep subscriber state, provider IDs, SDP, ICE candidates and TURN credentials out of the snapshot.

Retire referencing subscriptions before deleting a publisher. Preserve the owning SFU session ID and known mids or the unresolved track name in durable cleanup tasks. If inspection discovers a mid, persist it before closure. Migration from version 5 journals outstanding allocations before removing the old mappings. Membership, playback, messages and uploads survive the voice migration. A lookup of a missing room stays read-only.

## R2 object keys (93)

```text
rooms/{room_id}/videos/{video_id}/init.mp4
rooms/{room_id}/videos/{video_id}/seg_000.m4s
rooms/{room_id}/videos/{video_id}/seg_001.m4s
...
rooms/{room_id}/videos/{video_id}/captions.vtt
rooms/{room_id}/videos/{video_id}/playlist.m3u8
```

One progressively updated playlist finalized on completion. Captions optional. Isolate each video prefix. Never upload original source files. Keys derive from IDs and canonical object names. Objects are first created by a client PUT. Delete the video prefix on discard and the room prefix on termination. See OQ-02 for cleanup evidence and the risk of media arriving after the delayed sweep.

## Cleanup tasks (94)

| cleanup_tasks column | Type    | Constraint             |
| -------------------- | ------- | ---------------------- |
| id                   | TEXT    | PK                     |
| video_id             | TEXT    | Nullable FK videos.id  |
| resource_type        | TEXT    | R2_PREFIX, SFU_SESSION |
| resource_identifier  | TEXT    |                        |
| attempt_count        | INTEGER | Default 0              |
| next_retry_at        | INTEGER |                        |
| created_at           | INTEGER |                        |

Persist tasks before external deletion. Link each discard task to its video and exact prefix. Room and voice tasks have no video ID. Retain the task through the delayed sweep and retry failures with exponential backoff. After the final pass succeeds, delete the task and matching retired upload and video atomically. Process through Durable Object Alarms. Delete remaining SQLite data only after external cleanup succeeds on termination. No permanent cleanup history. SFU tasks can run while the room remains active and share the room alarm with membership deadlines.

## Consistency and transactions (95)

- Related mutations execute in one SQLite transaction.
- Admission atomically checks room status, capacity and name uniqueness before insertion.
- Departure and resulting host reassignment are atomic.
- Video and upload creation/deletion are atomic.
- Upload completion and video availability changes are atomic.
- Acknowledgements and broadcasts follow successful commits.
- External R2, SFU and TURN calls occur outside transactions.
- Persist lifecycle states for recovery from partial external failures.

## Deferred details

Exact SQL migration implementation, numerical limits, retry timings, R2 verification protocol and media authorization contracts are not yet specified. This document records logical schemas, not executable DDL.

## Shared D1 diagnostics (OQ-21)

The environment's D1 database is separate from Room SQLite. `daily_metrics` stores only a UTC date and three cumulative daily counters. `client_errors` and `bug_reports` use UUID primary keys and indexed UTC receipt times in fixed-width ISO 8601 text with milliseconds and Z. The hourly task deletes both kinds at 30 days. Room termination does not remove reports. [Migration 0002](../../migrations/0002_diagnostics.sql) converts historical milliseconds and leaves unknown context null. Its create, copy, drop, rename and index statements are not one guaranteed transaction in D1, so an interrupted cutover can leave intermediate tables; stop writes, verify `client_errors` and `client_errors_utc` before retrying, and export existing reports first when they matter.
