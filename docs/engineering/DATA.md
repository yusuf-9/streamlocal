# Data modelling specification

Decisions 86–95 — Watch Party

## Conventions (86)

Each room owns an isolated Durable Object SQLite database. Use plural table names (except the confirmed `room_playback` name), snake_case columns, UUID v4 IDs as TEXT, Unix millisecond timestamps as INTEGER, seconds as REAL, booleans as INTEGER (0/1), and TEXT enums with CHECK constraints. Columns are NOT NULL unless explicitly nullable. Use foreign keys and direct SQL through the Durable Object SQLite API, without an ORM or query builder. Version schema migrations and execute them transactionally on initialization when necessary. A lookup without an existing schema is read-only. First creation runs migrations and writes the initial room in one transaction. After all cleanup work succeeds, remove the entire SQLite database and alarm using Durable Object storage.deleteAll().

## Rooms and participants (87)

| rooms column        | Type    | Constraint                  |
| ------------------- | ------- | --------------------------- |
| id                  | TEXT    | PK                          |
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
| room_id                    | TEXT    | Unique FK rooms.id                                |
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

At most one video per room. Metadata immutable after upload initiation except availability and available duration. Derive playlist URLs from IDs. Never persist presigned URLs. Upload lifecycle separate. Delete incomplete video record after discard cleanup.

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

Exactly one upload per video. Ownership immutable. Persist aggregate segment counters and the idempotency ID for upload start. Individual object statuses remain in client memory. Progress is uploaded_segments / total_segments × 100, indeterminate until total known. Generate presigned URLs on demand. Trust authorized completion per decision 115. The sweep deadline survives eviction and covers outstanding upload grants. Delete upload and video together after successful discard cleanup.

## Room playback (91)

| room_playback column | Type    | Constraint                   |
| -------------------- | ------- | ---------------------------- |
| room_id              | TEXT    | PK, FK rooms.id              |
| status               | TEXT    | IDLE, PLAYING, PAUSED, ENDED |
| position_seconds     | REAL    | Default 0                    |
| updated_at           | INTEGER |                              |

Initialize one record on room creation. Persist host commands, host reassignment and periodic host position updates. PLAYING position is stored position plus elapsed seconds, capped at available duration. Individual playback positions and buffering states are transient. Discard resets to IDLE and zero. No event history.

## Voice sessions (92)

| voice_sessions column | Type    | Constraint                                  |
| --------------------- | ------- | ------------------------------------------- |
| participant_id        | TEXT    | PK, FK participants.id                      |
| sfu_session_id        | TEXT    | Nullable                                    |
| publication_id        | TEXT    | Nullable UUID; also the SFU track name      |
| audio_mid             | TEXT    | Nullable; required for forced closure       |
| pending_track_id      | TEXT    | Nullable UUID of an unresolved allocation   |
| status                | TEXT    | CONNECTING, CONNECTED, RECONNECTING, FAILED |
| mic_status            | TEXT    | UNAVAILABLE, MUTED, UNMUTED                 |
| updated_at            | INTEGER |                                             |

Each participant has at most one voice summary. Its SFU fields belong only to the microphone. A listener can have a summary without a publisher session. Schema version 5 journals legacy shared tracks for closure and removes their provider mappings before installing the per-stream table.

`voice_subscriptions` uses the composite key `(participant_id, publication_id)` and a unique constraint on `(participant_id, publisher_id)`. It stores the receiver attempt UUID `subscription_id`, private `sfu_session_id`, nullable receiving `mid` and Boolean `awaiting_answer`. A null mid records an unresolved allocation. A mid belongs to that SFU session only. A lookup of a missing room stays read-only. Departing participants' voice rows and subscriptions are deleted. A durable SFU cleanup task retains the retired session ID, its known mids and the publication UUID of any unresolved allocation. When inspection discovers the allocated mids, the task stores them and clears the unresolved UUID before external closure. The snapshot maps to the public voice session and does not include provider session IDs, SDP, ICE candidates or TURN credentials. Speaking detection is entirely client-side.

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
| resource_type        | TEXT    | R2_PREFIX, SFU_SESSION |
| resource_identifier  | TEXT    |                        |
| attempt_count        | INTEGER | Default 0              |
| next_retry_at        | INTEGER |                        |
| created_at           | INTEGER |                        |

Persist tasks before external deletion. Delete successful tasks immediately; reschedule failures with exponential backoff. Process through Durable Object Alarms. Delete remaining SQLite data only after external cleanup succeeds on termination. No permanent cleanup history. SFU tasks can run while the room remains active and share the room alarm with membership deadlines.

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
