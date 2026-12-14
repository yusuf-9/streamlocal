# Voice conferencing specification

Status: Approved decisions 125–133; provider-specific contracts remain provisional.

## Topology (125)

- One RTCPeerConnection and SFU session per participant, with at most one published microphone track and one subscription per other publishing participant.
- One SFU application per deployment environment. Room DO enforces room isolation and mediates all SFU/TURN signaling over WebSocket; media flows directly to Cloudflare.
- Serialize SDP negotiations per session. Server API secrets never reach clients.

## Initialization (126)

After room.snapshot, request temporary TURN credentials, create the PeerConnection with ICE servers, request microphone access, establish an SFU session, publish microphone if permitted, and subscribe to existing publications. Notify existing participants of new publications. Initialize independently of video. Denied microphone permission permits listen-only participation; later capture does not require a new session. Validate all subscription targets against room membership.

## Subscriptions (127)

Automatically subscribe to new publications and close unavailable subscriptions, releasing audio resources. Replace subscriptions when session or track identifiers change. Serialize subscription changes through the negotiation queue. Maintain participant-to-track mapping for playback and activity analysis. Remote audio autoplays where permitted. No manual subscription controls. Mute disables the local track without unpublishing; unmute requires no renegotiation.

## Recovery (128)

Attempt ICE restart if supported; if unsuccessful, recreate PeerConnection and SFU session, republish microphone and restore subscriptions. Preserve mute preference and notify peers of changed track identifiers. Existing audio may continue during WebSocket loss; defer signaling until reconnection. Bound automatic recovery and offer manual retry. Voice failure does not affect membership, video or chat.

## Cleanup (129)

Temporary WebSocket loss does not immediately terminate voice. Explicit departure, grace expiry, session replacement and room termination trigger applicable server-side track closure. Persist failed cleanup and retry via DO alarms. Clients close PeerConnections, stop microphone tracks and release audio analysis resources on departure or termination. TURN credentials expire naturally. Exact provider cleanup operations remain provisional.

## Speaking activity (130)

Use Web Audio AnalyserNode on local and subscribed remote tracks. Calculate RMS amplitude every 100 ms by default, with configurable threshold and 300 ms hold after activity falls below threshold. Muted participants never appear speaking. Release analysis resources on track removal. No server processing, events or persistence.

## Capture (131)

Use getUserMedia with default input/output devices. Disable echo cancellation, noise suppression and automatic gain control where supported. Prefer Opus; leave bitrate, sample rate and channels to negotiation. Start unmuted upon permission. Mute retains microphone and publication. No device selector, quality settings or individual volume controls. Capture failure preserves reception and allows manual capture retry.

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

## Provider-specific follow-up

Decisions 92 and 105 remain provisional: persist session and publication identifiers and voice/mic status, but not SDP, ICE candidates or TURN credentials. Finalize exact track identifiers (including those required for closure), request/response schemas, SDP negotiation sequence, ICE restart support, TURN TTL and cleanup semantics against the actual Cloudflare API before implementation. The approved logical voice contracts are connect, publish, subscribe, renegotiate, TURN credential issuance, mute and status; publication/removal and participant updates are broadcast. Exact provider payloads have not been verified here.
