# Watch Party — Glossary

| Term                   | Meaning                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Room                   | Ephemeral watch-party domain aggregate, with one authoritative Durable Object.                                                  |
| Participant            | Identity bound to one running client instance, admitted to a room; not a user account.                                          |
| Host                   | Current participant with administrative/video/global playback privileges; role is server-derived and transferable on departure. |
| Grace period           | Default 120-second window retaining disconnected membership, name and capacity reservation.                                     |
| DO                     | Cloudflare Durable Object; room authority, SQLite persistence and WebSocket lifecycle.                                          |
| Alarm                  | Persistent DO timer scheduled at earliest pending lifecycle/cleanup deadline.                                                   |
| Snapshot               | Initial full server state sent over WebSocket, including on reconnect.                                                          |
| Authoritative playback | Room-level host intent and estimated position, distinct from individual actual playback.                                        |
| Upload frontier        | End of contiguous published playable media; reaching it while incomplete is buffering, not completion.                          |
| Stream copy            | Remuxing encoded audio/video without re-encoding them.                                                                          |
| HLS                    | HTTP Live Streaming; playlist and media segment format used for progressive video.                                              |
| fMP4                   | Fragmented MP4 initialization and media segments.                                                                               |
| R2                     | Private Cloudflare object store for playlists and media.                                                                        |
| Presigned URL          | Temporary object/operation-scoped authorization for R2, not an application session token.                                       |
| SFU                    | Selective Forwarding Unit used for audio conference media routing.                                                              |
| TURN                   | Relay service providing temporary ICE credentials for WebRTC connectivity.                                                      |
| SFU session            | Provider resource associated with one participant PeerConnection; exact identifiers subject to provider verification.           |
| Speaking indicator     | Local RMS-based UI state; not transmitted or persisted.                                                                         |
| Acceptance gate        | Required evidence and owner review before declaring a milestone complete.                                                       |
