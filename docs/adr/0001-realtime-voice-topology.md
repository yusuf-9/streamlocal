# ADR 0001: Realtime voice session topology

## Status

Proposed, pending deployed twelve participant verification.

## Decision

Use one publishing SFU session per participant and one receiving SFU session per participant. The receiving session subscribes to all currently published microphone tracks in a single batch (maximum eleven tracks for a twelve person room), then applies later publication changes through one serialized mutation queue for that session.

The Worker remains the authorization boundary and retains the SFU App Secret. The browser holds only its own session identifiers and SDP. TURN credentials are issued by an authenticated, room-bound Worker route with a one hour maximum lifetime and cannot outlive the room.

## Rationale

Separate sessions make publication ownership explicit and let a listener omit the publisher session. Cloudflare supports batched remote track subscriptions and requires operations on the same SFU session, including renegotiation, to be serialized. The service currently documents a maximum of 64 tracks per request, so the room's 12 participant limit fits one initial subscription batch.

## Verification still required

The deployed topology, track renegotiation ordering, reconnect recovery, and current account quotas must be exercised with twelve participants and multiple browser/network combinations before this ADR is accepted. The current implementation has not completed that verification.
