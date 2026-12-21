# Watch Party — Domain Model

Status: Confirmed domain requirements (decisions 60–69). This document defines logical entities and business rules, not physical schemas or transport contracts. Later confirmed decisions supersede conflicting earlier requirements.

## 1. Entities and relationships

| Entity               | Responsibility                              | Ownership / cardinality             |
| -------------------- | ------------------------------------------- | ----------------------------------- |
| Room                 | Lifecycle, expiry, host ownership           | Aggregate root                      |
| Participant          | Identity, membership, connectivity          | Room: 0..many                       |
| Chat Message         | Immutable participant-authored message      | Room: 0..many; participant: 0..many |
| Video                | Selected media, metadata, availability      | Room: 0..1 active, 0..many retiring |
| Upload               | Processing, transfer, progress and recovery | Video: exactly 1                    |
| Room Playback        | Authoritative playback intent and position  | Room: exactly 1                     |
| Participant Playback | Actual local player state                   | Participant: 0..1                   |
| Voice Session        | One sending or receiving transport          | Participant: 0..N                   |

Host is a participant role, not an entity. There is no User entity or persistent cross-room identity. Invitations are derived from room IDs, not separate entities. System alerts are transient events, not chat entities. No child exists independently of its room. Departed participant records survive only for historical attribution. Participant playback and voice represent current state, not historical records.

## 2. Room lifecycle

`ACTIVE → TERMINATING → TERMINATED`

- Creation enters ACTIVE directly; empty rooms remain active.
- Expiry occurs 24 hours after creation, regardless of activity. Current host may terminate early with confirmation.
- Termination immediately rejects further participant operations, notifies connected clients, stops playback/upload/voice, and initiates cleanup of all room data and media.
- Cleanup failures are retried until successful. TERMINATED means cleanup completed; it is conceptual, not a retained permanent record.
- Transitions are irreversible; room IDs are never intentionally reused.

## 3. Participant lifecycle

| From         | To           | Trigger                            |
| ------------ | ------------ | ---------------------------------- |
| None         | DISCONNECTED | Successful admission or creation   |
| DISCONNECTED | CONNECTED    | Authenticated WebSocket connection |
| CONNECTED    | DISCONNECTED | Connection lost                    |
| DISCONNECTED | LEFT         | Two-minute grace expires           |
| CONNECTED    | LEFT         | Explicit leave                     |

CONNECTED and DISCONNECTED reserve capacity and display name. The grace period applies even if the initial connection never occurs. LEFT is irreversible; old credentials cannot restore membership. Rejoining requires new identity. Room termination overrides all states and deletes records.

Identity is scoped to the current browser tab's stored admission. The JWT lives in that tab's sessionStorage (or page memory if storage is unavailable) and is cleared on tab close, explicit leave, terminal room state or rejection; a new tab or reopening creates a new identity. Refresh revalidates the stored admission against current server membership and automatically restores the same identity within grace; same-instance network recovery within grace restores identity. Names are immutable, trimmed, 1–30 characters, Unicode, case-insensitively unique among non-departed participants. Historical attribution remains unchanged.

## 4. Host ownership

- Creator is initial host. At most one host exists; host must be a non-departed participant.
- Disconnect retains ownership during grace; timely reconnect preserves it.
- Explicit leave or grace expiry atomically transfers ownership to the oldest connected participant by admission time, using participant ID as deterministic tie-breaker.
- If no connected successor exists, ownership is vacant; next participant to establish a connection becomes host.
- Former host rejoins as viewer unless ownership is vacant when they connect.
- Server alone determines ownership; no voluntary transfer or claim. Notify connected participants of changes.
- Succession does not reset chat, voice, video or upload. Authoritative playback adopts successor's local position and intent without repositioning others.
- Only host can upload, discard incomplete video, issue global playback commands or terminate room. All participants may chat, use voice, invite and leave; viewers may independently control local playback and synchronize with host.

## 5. Upload lifecycle

| State       | Meaning                                                     |
| ----------- | ----------------------------------------------------------- |
| PROCESSING  | Local processing started; no playable media yet             |
| UPLOADING   | Processed segments are being uploaded                       |
| INTERRUPTED | Processing or transfer cannot currently continue            |
| COMPLETED   | All selected media successfully uploaded                    |
| DISCARDING  | Processing/transfer stopped; associated media being deleted |

Segmentation completes before transfer begins. Normal progression is PROCESSING → UPLOADING → COMPLETED; interruption may occur during processing or uploading. Recovery returns to the applicable processing/uploading phase, only by the original host application instance while it still holds ownership. Successfully uploaded segments are retained on recovery. Host succession does not discard media; successor may retain available media or discard it, but cannot resume the former host's local upload.

Cancellation of incomplete upload equals discard and requires confirmation. Discard immediately resets playback to IDLE and retires the active video. The host may upload another video as soon as discard commits. The room retains the discarded video and upload until their background cleanup succeeds. COMPLETED cannot be discarded or replaced. Room termination overrides all upload states.

Selected media consists of one video track, one audio track if present, and optionally one embedded subtitle track. If multiple tracks exist, host selects before processing; audio cannot be omitted if present. Audio-less files accepted; video-less files rejected. Unsupported unselected tracks do not invalidate compatible selected tracks. No changes after upload begins. Video/audio must be stream-copied, not transcoded.

## 6. Video availability

`UNAVAILABLE → PARTIALLY_AVAILABLE → FULLY_AVAILABLE` (direct UNAVAILABLE → FULLY_AVAILABLE is valid for short or fully uploaded files).

- UNAVAILABLE: insufficient media to initiate playback.
- PARTIALLY_AVAILABLE: playable but incomplete.
- FULLY_AVAILABLE: entire media successfully uploaded and available.
- Available duration is monotonic within an upload; interruption does not reduce it.
- Availability begins when initial buffering threshold is reached or upload completes, whichever occurs first. Server initiates playback for all.
- Seek is restricted to available duration; reaching incomplete frontier buffers rather than ends playback.
- Discard removes the video from the active room view; fully available video survives until room termination.

## 7. Playback

| State     | Room Playback                | Participant Playback     |
| --------- | ---------------------------- | ------------------------ |
| IDLE      | No playable video            | No playable video        |
| PLAYING   | Authoritative playing intent | Local playing            |
| PAUSED    | Authoritative paused intent  | Local paused             |
| BUFFERING | Not applicable               | Waiting for media        |
| ENDED     | Host reached end             | Local player reached end |

Room Playback represents host intent, not necessarily actual player state. Participant Playback represents actual local state, including host. Host play/pause/seek propagates globally; viewer actions remain local. Buffering does not automatically pause others. No automatic corrective seeking. Participants can see each other's positions and states; viewer can explicitly synchronize with host. Position reports every five seconds and immediately on relevant state changes; transient participant position updates need not be persisted individually.

When host disconnects, authoritative state remains and PLAYING position advances capped at available duration. Late joiners initialize from authoritative position and state; if no playable video, wait. When host finishes, Room Playback becomes ENDED; others may continue independently. Late joiners in ENDED start at beginning paused. Succession adopts new host's current position and intent without forcing others to seek. Discard resets all playback to IDLE. No automatic replay or room termination on playback end.

## 8. Voice session

A participant can publish one microphone and subscribe once to each other publisher. A publishing session becomes available when its negotiated WebRTC connection reaches connected and the room accepts the report. A receiving session belongs to the listener and references that exact publishing session. Replacing a publication retires its receivers. A receiver failure affects only that listener's connection to that speaker.

A participant's row reflects the local publishing connection for self and the local receiving connection for each available speaker. Recovery and exhausted retry states belong to the affected browser stream. A listener can receive audio while capture is pending or unavailable.

Microphone state is independent: UNAVAILABLE (permission denied/no usable input), MUTED (available but transmission disabled), UNMUTED (transmission enabled). Default unmuted subject to permission. Receive-only participation is supported. Muting does not terminate voice. Speaking activity is transient. Voice failure does not affect membership; mute preference survives same-instance reconnect. Leave/removal destroys voice session; room termination destroys all sessions. Voice is available independently of video.

## 9. Chat and transient alerts

Only participant-authored messages are persisted. Messages are immutable; server determines timestamps and ordering. Historical attribution survives departure. Retrying with the same client message ID for the same participant must not duplicate a message. Only persisted messages appear in shared history. All messages are deleted at room termination.

Client delivery states: PENDING (sent, awaiting acknowledgement), SENT (persisted and acknowledged), FAILED (delivery failed or unconfirmed). Reconnect reconciles pending messages with history; manual retry is idempotent. No offline send queue; input disabled during connection loss, unsent text retained in memory.

System alerts announce joins, departures and host changes to currently connected participants only. They are server-generated, never persisted, replayed or included in chat history. Temporary disconnect/reconnect is reflected in participant status rather than a system alert.

## 10. Open technical details

The following are not additional approved decisions: exact initial buffering threshold; precise upload transition/event definitions and cleanup retry mechanism; mapping successor BUFFERING state to authoritative intent; synchronization action when host is ENDED or absent; voice recovery transitions and retry policy; authentication/media authorization and global capacity coordination. Resolve these in subsequent specifications. No database tables, API event schemas or implementation choices are implied by logical entity separation.
