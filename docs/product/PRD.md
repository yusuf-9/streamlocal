# Watch Party — Product requirements

Status: consolidated draft for owner review. Later confirmed decisions supersede earlier conflicting requirements. Technical contracts, schemas and implementation details are deferred unless explicitly established.

## 1. Public experience

- Landing page: introduction, selling points, room creation. About: motivation, author, operation, open source and limitations. Privacy policy: collection, retention and deletion. Terms: acceptable use, copyright and service limitations. GitHub: source, self-hosting, development and issue reporting. Public header links to the repository; the footer credits the author.
- No FAQ, blog, contact page, dashboard or separate documentation site. Public pages static and SEO-friendly; room pages client-rendered and excluded from indexing.
- Responsive portrait and landscape mobile and desktop UI; recent Chrome, Firefox, Edge and Safari; capability detection. No legacy support, native app, PWA or service worker. Background operation is not guaranteed; warn hosts about backgrounding during upload.

## 2. Creation, admission and identity

- Create room with a required room name, display name and Turnstile. Room is created immediately after successful verification and capacity checks. Anyone with the invitation link can see the room name before joining. Video is optional; invite, chat and voice work before upload.
- Cryptographically random non-guessable room ID. Stable invitation URL contains only room ID, never JWT. All participants may copy/share it. No password, invitation regeneration/revocation, public directory, waiting queue or admission approval.
- Join with display name and Turnstile, subject to room existence, expiry and capacity. Link alone does not authorize access to stored content. Show appropriate unavailable/full errors.
- Display name: 1–30 characters after trimming, nonblank, Unicode, case-insensitive uniqueness among active/reserved participants, immutable during session; no profanity filter or custom avatars. Historical chat retains sender name.
- Each browser tab is a separate participant. The room admission JWT is kept only in that tab's sessionStorage so a refresh can revalidate membership and automatically rejoin the same participant without a rejoin prompt; it is not saved to localStorage or cookies and is cleared on leave, terminal room state, rejection or tab close. A new tab or reopening requires new admission and identity. If revalidation fails because membership was removed, the room closed or grace expired, the stored admission is cleared and the join form or unavailable state is shown. Server membership and grace remain authoritative. Multiple rooms/tabs are independent and count separately. JWT is room-specific; departed/expired identities cannot reuse tokens.
- Host counts toward capacity. Disconnected participants reserve their slot and name for two minutes; explicit departure releases both immediately. Reconnect within same running instance does not require Turnstile again.

## 3. Room lifecycle and host

- Fixed 24 hours from creation, even when empty. Show creation and expiration date/time and explain 24-hour expiry. No countdown, alerts, extension or automatic migration.
- Creator is initial host. Explicit leave immediately relinquishes identity and host role. Unexpected disconnection (including refresh or closure) retains identity and host role for two minutes. A refresh revalidates the tab's stored admission and automatically reconnects; tab closure remains an ordinary disconnect whose sessionStorage is discarded by the browser. Retry connection every second per baseline; successful reconnect within grace restores identity and role. Expiry of grace removes participant; new admission required.
- Host transfers to longest-standing connected participant on departure or grace expiry. If none connected, role vacant until next participant connects. No voluntary transfer or automatic reclamation by former host. Notify all of host changes. Existing playback continues during grace.
- On reconnect retrieve authoritative shared state, full chat and participants. Initialize playback at host position/state. No persisted local preferences; new application instances use defaults. Same-instance voice recovery preserves mute state. Show nonblocking connectivity indicator; other participants see disconnection/reconnection.
- Only current host can terminate early, with explicit confirmation. Expiry uses same closure flow without confirmation. Notify participants, close sockets and voice sessions, stop uploads/playback, delete all room data and media, show room-closed screen. Later access shows unavailable.

## 4. Participants and permissions

- List connected and temporarily disconnected participants; distinguish status, host and self. Host first, then join order. Remove departed/timed-out participants. System chat messages announce joins, departures and host changes; transient disconnect/reconnect only in list.
- Host alone may upload, discard incomplete uploads, issue global play/pause/seek and terminate. Host play/pause/seek always global, not independent local commands. Viewers can control their own playback and sync with host. Everyone can chat, use voice, share invitation, leave, adjust local video volume/mute/fullscreen/subtitles.
- No kick, ban, forced mute, room lock or moderation tools.

## 5. Video selection and upload

- One successfully completed video per room; no replacement or queue. Incomplete upload may be discarded and replaced. All video content types allowed subject to compatibility and rights.
- Host selects local file; validate size, container and selected codecs before processing/upload; reject unsupported files with specific explanation. Turnstile on starting upload per baseline. Explicit confirmation before processing.
- Exactly one video track required; select one if multiple. If source contains audio, select exactly one audio track; cannot omit it. Silent source accepted. Optional one embedded subtitle track, selectable or omitted. Ignore unsupported unselected tracks. No external subtitles, styling, audio switching or track changes after upload starts.
- FFmpeg-wasm segments/remuxes in host browser; selected video and audio stream-copy only, never transcode. Upload HLS to R2; preserve entire uploaded timeline. Host reports progress; server starts playback automatically for everyone once sufficient media is uploaded (threshold TBD). Processing/upload independent of playback.
- Show upload status, progress and available duration to all. Show filename, total duration, resolution, video/audio codecs and original size; technical details may be expandable. Warn host against refresh, closure or backgrounding during upload.
- Host can cancel ongoing upload with confirmation. Temporary connectivity loss pauses upload; resume automatically on restoration while identity retained. Retry failed segments automatically, then offer manual retry; do not reupload successful segments. No dedicated pause/resume controls. Refresh/closure prevents original participant from resuming.
- Interrupted upload retains previously uploaded playable media. On permanent host loss mark interrupted, transfer playback authority, retain media. Current host may keep it or discard and start another. No automatic discard on host transfer.
- Discard requires confirmation, cancels processing/upload, stops all playback, deletes associated R2 media, resets video/playback state, returns everyone to waiting state; chat, voice and identities unaffected.

## 6. Playback and synchronization

- Server-triggered initial playback includes host. Browser autoplay restrictions may require user interaction. Independent playback thereafter; no automatic drift correction or corrective seeking.
- Host play/pause/seek propagates to all; viewer play/pause/seek is local. All may seek within uploaded range, never beyond it. Full uploaded timeline remains accessible during upload.
- Late join/reconnect initializes at host's current position and playing/paused state, capped at available duration. If host disconnected use last known position/state. Before playback starts show waiting/upload progress. Existing participants unaffected. Late joiners may watch after host finishes.
- Participant list shows each playback timestamp and playing/paused/buffering state. Clients send WebSocket position updates every 5 seconds and immediately on play/pause/seek/buffering transitions; server broadcasts to others. Recipients extrapolate locally between updates. Disconnected participants show last known position. Transient reports need not each be persisted; authoritative host state must be recoverable.
- Viewers can manually sync position and playing/paused state with host only. No viewer-to-viewer sync. No automatic correction.
- Reaching uploaded frontier before completion means buffering, not completed. Show waiting-for-data message; resume automatically when enough data arrives unless manually paused. Interrupted upload indicates no additional media currently uploading. Other participants, voice and chat unaffected.
- Completed upload reaching actual end stops local playback. Video remains available; seek backward and rewatch; host may restart for everyone. No automatic replay or room closure. Voice/chat continue.
- Controls: play/pause, seek bar, position/available duration, volume/mute, fullscreen, subtitle toggle when available. Keyboard shortcuts for play/pause, seek, volume, mute, fullscreen; disabled while typing chat. No playback speed, quality selection, picture-in-picture or download UI.
- Check playback compatibility per participant. Incompatible browser may still join, chat and voice; show specific explanation. No transcoding fallback. Exact supported matrix TBD.

## 7. Voice conferencing

- Audio-only Cloudflare SFU/TURN; available immediately on admission, independent of video. Default unmuted subject to consent and browser permission. Self mute/unmute; microphone status and active speaking shown in participant list.
- Denied microphone permission does not prevent listening, chat or video. User may grant permission later without rejoining.
- Default browser microphone and output; no device selector, push-to-talk, conference volume or individual volume controls. Video volume remains independently adjustable. Request microphone capture with echo cancellation off, noise suppression on and automatic gain control on where supported.
- Automatically recover voice connection on failure; preserve mute state within same running instance, indicate unavailable voice connection to others, manual retry if automatic recovery fails. Reconnect voice after room connection recovery subject to permissions.

## 8. Text chat

- Plain text with sender display name and timestamp; clickable URLs without previews. Maximum length enforced (value TBD). No editing/deletion, replies, reactions, mentions, attachments or rich text.
- Full room-lifetime history available to late joiners and on reconnection; historical names retained. System messages as specified in section 4. Delete all history on room closure.
- On WebSocket loss keep received messages visible and unsent input in memory; disable sending until restored. No offline queue. Reconnect fetches full history including missed messages. Reconcile pending acknowledgements by unique client message ID; manual retry without duplicates.

## 9. Failure isolation and limits

- Video failure must not interrupt chat/voice; voice failure must not interrupt video/chat. Recoverable network failures automatically retry; unrecoverable failures show feature-local error and manual retry where applicable. WebSocket loss allows existing media/voice to continue where technically possible during grace. Closure overrides all subsystem states.
- Enforce file size, participant capacity and concurrent room limits server-side; client validation alone insufficient. Reject new rooms at deployment capacity without affecting existing rooms. Exact values TBD.
- No application-level rate limits, IP tracking/bans, reputation or automated content moderation. Turnstile on create/join/start upload; no challenges during ordinary activities. Baseline relies on Cloudflare platform protections. Resource exhaustion and spam remain accepted risks requiring security review.

## 10. Open decisions and consistency review

The following are not settled by the product discussion and must be resolved before implementation of affected features:

- Exact capacity, file size, message length, startup buffer, retry budgets, supported codecs/containers/subtitle formats, keyboard bindings and measurable reliability/latency targets.
- WebSocket authentication transport compatible with room admission JWTs persisted in per-tab sessionStorage; authorization of HLS requests and revocation on departure; server-side enforcement of direct uploads and global room capacity. The baseline's no-global-database assumption may need revision for the latter.
- Distinguish cancellation (section 5) from interruption and discard: whether explicit cancellation retains partial media or is identical to discard was not explicitly decided.
- Playback state when host is absent, stalled, ended or replaced: exact extrapolation and late-join defaults need clarification, especially after host finishes. Drift warning versus timestamp-only UI also needs clarification.
- Reconnection preference reset versus same-instance voice mute preservation: latter explicitly confirmed for voice recovery; clarify room WebSocket recovery behavior for other local preferences.
- Initial admission without a successful WebSocket connection, silent disconnect detection, upload fencing/cleanup races, and expiry cleanup failures require domain/technical specifications.
- Browser autoplay, background operation, disabled audio processing and native codec support are capability-dependent; verify with prototype and compatibility tests. No guarantee of universal playback.
- Original draft's automatic discard on host loss, unconditional refresh-based identity restoration, no capacity limits, viewer-control exclusion and 15-second host heartbeat are superseded by later decisions. Refresh restoration now applies only to the same tab's stored admission revalidated against current server membership and grace. Discard now deletes partial media immediately as a product requirement, rather than allowing continued playback. Actual cleanup mechanics remain technical work.
