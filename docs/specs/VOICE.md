# Voice conferencing specification

Status: Approved decisions 125–133 with documented Cloudflare API details for M5.

## Topology (125)

- One RTCPeerConnection and SFU session per stream, with at most one published microphone track and one subscription per other publishing participant.
- One SFU application per deployment environment. Room DO enforces room isolation and mediates all SFU/TURN signaling over WebSocket; media flows directly to Cloudflare.
- Serialize SDP negotiations per session. Server API secrets never reach clients.

## Initialization (126)

After room.snapshot, request microphone access and subscribe to remote publications independently of capture and video. Request temporary TURN credentials for new transports. Concurrent lookups can share an in-flight request. If no media exists, create no peer. Gather the microphone offer before `voice.publisher.session.create`, then publish on that dedicated session. A denied or pending microphone permits listen-only participation. Later capture creates a separate publishing session and preserves receivers.

After `voice.publisher.session.created`, send the local SDP offer and apply the returned answer. Keep the allocated track private during negotiation. Once the answer has been applied and the peer is connected, send `voice.publisher.connected` for this session. Recheck the current connection state when negotiation settles to cover an early callback. Only the current authenticated publisher can make this session available. A lost acknowledgement must not duplicate the availability announcement.

Use an ICE candidate pool size of one per peer. For both offers and answers, measure the wait from when the local description has been set. Check the initial SDP for pooled candidates and recheck on candidate and state changes.

- Proceed on gathering completion or when both server-reflexive and relay candidates are present.
- From 1.5 seconds onward, either a server-reflexive or a relay candidate suffices.
- At 10 seconds, use any available candidate, including a host candidate. If gathering completes or reaches the deadline without candidates, fail only that stream through bounded recovery.

Clear gathering timers on settlement or disposal. No gathering timer applies to connection establishment once the SDP is ready. Browser debug diagnostics may include the description type, first observed time by candidate type, total wait and outcome. Exclude SDP, addresses, identifiers and credentials.

## Subscriptions (127)

Discover available publishers through the initial or reconnect snapshot and live `voice.publisher.available` events. Withhold the publication ID from other participants until the publisher is connected. Apply the same readiness check on the server before allowing a subscription.

Each remote publication gets a dedicated receiving peer. The server validates the current publisher, allocates a receiving SFU session and returns the subscription UUID in `voice.subscriber.session.created`. The client requests the SFU offer in a separate message. Only that receiver answers the returned offer. After the SFU accepts the answer and the browser peer connects, report `voice.subscriber.connected` privately. Receiving mids may repeat on different peers. Each peer serializes its own SDP operations. Signaling and ICE gathering proceed independently across streams.

Automatically subscribe to new publications and close unavailable subscriptions, releasing audio resources. Replace subscriptions when session or track identifiers change. Maintain participant-to-track mapping for playback and activity analysis. Remote audio autoplays where permitted. A definitive rejection of an individual subscription uses the voice retry interval and attempt limit while established audio continues. The existing voice retry action retries failed subscriptions when automatic retries are exhausted. No per-subscription controls. Mute disables the local track without unpublishing; unmute requires no renegotiation.

## Recovery (128)

Replace only the failed stream’s PeerConnection and SFU session. A failed publisher republishes the microphone. A failed receiver resubscribes with a fresh attempt ID. Keep other audio running. Preserve mute preference and notify peers of changed track identifiers. Existing audio may continue during WebSocket loss; defer signaling until reconnection. Bound automatic recovery and offer manual retry. Voice failure does not affect membership, video or chat.

## Cleanup (129)

Temporary WebSocket loss does not immediately terminate voice. Explicit departure, grace expiry, session replacement and room termination trigger applicable server-side track closure. Persist failed cleanup and retry via DO alarms. Clients close PeerConnections, stop microphone tracks and release audio analysis resources on departure or termination. TURN credentials expire naturally. Provider closure and retry semantics are given below.

## Speaking activity (130)

Use Web Audio AnalyserNode on local and subscribed remote tracks. Calculate RMS amplitude every 100 ms by default, with configurable threshold and 300 ms hold after activity falls below threshold. Muted participants never appear speaking. Release analysis resources on track removal. The Enable audio control can resume suspended speaking analysis even when remote playback is absent or has already started. No server processing, events or persistence.

## Capture (131)

Use getUserMedia with default input/output devices. Request microphone capture with echo cancellation off, noise suppression on and automatic gain control on where supported. Prefer Opus; leave bitrate, sample rate and channels to negotiation. Start unmuted upon permission. Mute retains microphone and publication. No device selector, quality settings or individual volume controls. Capture failure preserves reception and allows manual capture retry.

## Configuration (132)

| Environment variable              | Default |
| --------------------------------- | ------: |
| VOICE_TURN_CREDENTIAL_TTL_SECONDS |   86400 |
| VOICE_MAX_RECOVERY_ATTEMPTS       |       3 |
| VOICE_RECOVERY_INTERVAL_MS        |    2000 |
| VOICE_ACTIVITY_SAMPLE_INTERVAL_MS |     100 |
| VOICE_ACTIVITY_HOLD_DURATION_MS   |     300 |
| VOICE_ACTIVITY_RMS_THRESHOLD      |    0.02 |

Deployment-level configuration only. Verify TURN TTL against provider API; tune RMS threshold during testing. Expose only nonsecret client configuration.

## Error handling (133)

| Failure                       | Recovery                     |
| ----------------------------- | ---------------------------- |
| Microphone permission denied  | Listen-only mode             |
| Microphone unavailable        | Manual capture retry         |
| TURN credential request fails | Retry request                |
| SFU session creation fails    | Retry initialization         |
| Publication fails             | Retry publication            |
| Subscription fails            | Retry affected subscription  |
| SDP negotiation fails         | Recover or recreate session  |
| ICE fails                     | Connection recovery workflow |
| Audio autoplay blocked        | Enable-audio button          |

Isolate voice errors from video/chat and unaffected subscriptions where possible. Bound automatic retries, offer manual retry, and log diagnostics without credentials.

## Cloudflare provider contract

- `POST /apps/{appId}/sessions/new` creates a session without a body. The session ID stays in the room server. For publication, send an endpoint offer with `location: local`, the offered audio mid and a server-assigned publication UUID as the track name to `POST /sessions/{sessionId}/tracks/new`. Verify the individual track result and apply the returned answer. [Connection API](https://developers.cloudflare.com/realtime/sfu/api/), [OpenAPI schema](https://developers.cloudflare.com/realtime/static/realtime-api-2024-05-21.yaml)
- For reception, resolve the publishing session and track name from current room membership. Send a remote track request without endpoint SDP to the receiving session's `tracks/new`. Map the receiving mid before applying the returned offer. Send the browser's answer to `PUT /sessions/{sessionId}/renegotiate` before starting a later mutation. Wait for the first media exchange to connect before adding subsequent tracks. [Connection patterns](https://developers.cloudflare.com/realtime/sfu/get-started/connection-patterns/)
- Force close known mids on their owning session with `PUT /sessions/{sessionId}/tracks/close`. Verify each item and batch closure into requests of at most 64 mids. Journal the publication UUID before track creation and inspect the retired session for its allocated mid when the result is uncertain. Store a discovered mid durably before requesting closure so an interrupted close can retry by mid. Keep the unresolved cleanup task after an empty inspection because an in-flight mutation may still allocate the track. The provider's correlated `close_track_error` means that track is gone. Session inspection HTTP 410 means the session has ended. Closure tasks survive provider errors. Cloudflare documents no browser SFU ICE restart exchange, so M5 replaces only the affected connection when transport fails or SDP acceptance is unknown. A lost SDP response does not trigger replay on the same session. [Negotiation and recovery](https://developers.cloudflare.com/realtime/sfu/concepts/negotiation/), [Connection errors](https://developers.cloudflare.com/realtime/sfu/observability/error-codes/)
- TURN uses `POST /v1/turn/keys/{keyId}/credentials/generate-ice-servers` with a TTL in seconds. The default remains 86,400 seconds. The current provider ceiling is 172,800 seconds. The SFU API documents 50 operations per session per second and 64 tracks per request. This application serializes negotiations and creates one track per request. [TURN credentials](https://developers.cloudflare.com/realtime/turn/generate-credentials/), [TURN limits](https://developers.cloudflare.com/realtime/turn/faq/), [SFU limits](https://developers.cloudflare.com/realtime/sfu/platform/limits/)
