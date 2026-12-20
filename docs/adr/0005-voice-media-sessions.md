# Voice media sessions and publication readiness

Owner approved on 2026-12-20 for M5.2–M5.6. This extends [ADR 0004](0004-independent-voice-streams.md).

## Decision

A media session represents one browser PeerConnection and its Cloudflare SFU session. Store its role, owner and negotiation state once in Room SQLite. A subscriber references the exact publisher session it receives. A participant needs no microphone session to listen. At full participation, five people have five publishing rows and twenty receiving rows.

Each role has its own creation, SDP, connectivity and closure messages. The server assigns a fresh application UUID at creation and keeps the provider ID private. Use request IDs for replies and session IDs for the lifetime of the peer. A prior attempt cannot mark its replacement connected.

The browser reports WebRTC connectivity for the negotiated peer. The room exposes a publication only after accepting that report. Live notifications, snapshots and authorization all use this rule. A subscriber's status is private. The participant list uses the viewer's own connection to each speaker.

## Consequences

The separate receiver creation acknowledgement costs a signaling round trip. It gives the client a specific session to close or retry before requesting the offer. A connected transport does not guarantee audible media. Keep provider retries, mute and playback controls independent.

Version 6 retires previous voice mappings and journals outstanding track cleanup. Preserve room membership and other room data. Old clients cannot use the new signaling protocol. Drain active rooms before cutover and reload clients on the new build. Do not roll a migrated database back to code that only understands version 5.
