# Video feature specification

Status: approved decisions 108–124. See M3 acceptance for measured codec support and M4 for playback validation.

## Compatibility and selection

Support MP4, MKV, MOV and WebM inputs, targeting H.264, H.265, VP9 and AV1 video and AAC and Opus audio, subject to actual FFmpeg WASM and browser compatibility testing. Output fragmented MP4 HLS. Stream-copy audio and video exclusively; never transcode or reduce encoded quality, resolution or frame rate. Require one video track; select one audio track if present and optionally one embedded text subtitle track. Reject unsupported selected tracks, not unused tracks. Validate size, tracks and host playback compatibility before processing. Incompatible viewers retain chat and voice access. No track changes after initiation.

## Segmentation (109)

Run FFmpeg WASM in a dedicated worker. Complete segmentation before enumerating files or uploading. Target six-second segments aligned to existing keyframes; actual durations vary. Generate init.mp4, numbered media segments and optional captions.vtt. Never upload the original source. No guaranteed processing time. Keep segmented files in memory for v1; release resources on completion or discard. Incremental memory optimization is deferred (116).

## Upload authorization and scheduling (110, 117)

After segmentation, send video ID, initialization filename, ordered segment filenames and durations, optional subtitle filename and playlist filename through the existing upload.authorize contract. Server validates ownership and filenames, returns presigned PUT URLs; manifest is not persisted. Renew URLs for remaining objects as needed. Upload initialization first and optional captions before publishing the initial playlist. Schedule segments chronologically with four concurrent uploads by default. Publish only the contiguous uploaded prefix, even when later segments finish earlier. Serialize playlist writes. Report progress only after playlist publication succeeds. Do not repeat successful segment uploads. Segment count is known before uploading begins.

Send unconditional PUTs to the granted URLs. Continue refreshing the playlist grant for each publication. Persist a cleanup deadline before signing, delete immediately on discard or termination, then sweep again after the latest grant expiry plus five minutes. An outstanding PUT can recreate a deleted object, and media that commits after the delayed sweep can remain until R2 lifecycle expiry. See OQ-02 and the bucket lifecycle guidance in the infrastructure specification.

## Playlist and delivery (111)

Use a single playlist.m3u8 under rooms/{room_id}/videos/{video_id}/. Client generates and updates playlist; server does not modify it. During upload use EVENT without ENDLIST, retaining all published segments. Finalize as VOD with ENDLIST, keeping URL unchanged. Use absolute application-origin media URLs. Worker authorizes retrieval through Room DO and issues short-lived signed R2 GET redirects (307); R2 serves bytes directly. Disable caching of live playlist and redirect responses. Private R2 bucket; no proxying media bytes. Apply Bearer authentication to playlist, media and subtitle requests per [SECURITY.md](../engineering/SECURITY.md).

## Initial playback (112)

Server evaluates published contiguous duration on upload progress. At 60 seconds, or completion for shorter videos, atomically transition IDLE to PLAYING at zero and emit playback.started once per video to every participant including host. Host handles initial playback like every viewer. Autoplay blocking requires local manual play. At upload frontier buffer, then resume locally when sufficient media becomes available unless manually paused.

## Recovery (113)

Retry failed segment uploads with exponential backoff, three retries by default. On exhaustion mark INTERRUPTED; allow manual retry without resegmentation or reupload of successful segments. On WebSocket loss stop scheduling new uploads; after reconnect verify original upload ownership and current host role before resuming. Renew expired URLs automatically. Published media remains playable. Refresh/close loses in-memory segmentation data; replacement host can retain or discard incomplete media.

## Playback engine and synchronization (114, 118, 120)

Use HTML video with HLS.js primarily, native HLS fallback where supported. Check browser compatibility. Disable automatic live-edge seeking and latency correction; expose expanding seekable timeline. Recover transient network errors and destroy engine on discard, departure or termination. Host play/pause/seek commands authoritative; viewer controls local. Server commands include target position, status and timestamp; account for elapsed time on playing commands. Seek preserves authoritative playing/paused status. Sync with host aligns position and status. No periodic corrective seeking or speed adjustment. Programmatic changes must not generate authoritative commands. Buffering recovery resumes local position. Report local playback state every five seconds and on changes.

Snapshot initialization for late join and reconnect: IDLE waits; PLAYING seeks to estimated host position and plays; PAUSED seeks and stays paused; ENDED loads at zero paused. Cap positions at published duration. Manual retry on initialization failure. Do not restore previous independent viewer position or affect others during initialization.

## Completion (115)

Trust authorized client's completion report; atomically mark upload COMPLETED and video FULLY_AVAILABLE. No independent R2 listing, object verification or playlist inspection. This supersedes earlier [DATA.md](../engineering/DATA.md) and [CONTRACTS.md](../engineering/CONTRACTS.md) verification requirements. Client must finish all uploads and final playlist publication before reporting completion.

## Discard and cancellation (119, 123)

Host confirms cancellation/discard before completion. Terminate FFmpeg worker during segmentation or abort outstanding HTTP uploads and stop scheduling during upload. In one transaction the server marks the active video and upload DISCARDING, queues deletion of that video’s R2 prefix and resets room playback. Reject media and upload requests for that ID. Clear participant playback reports and notify everyone immediately after commit. A replacement can start immediately. Account for outstanding signed PUTs using the delayed sweep and bucket lifecycle rule described under upload authorization. Retry failed cleanup via alarms. Retain each retired video, its upload and the cleanup task until its own final deletion succeeds. Cleanup completion must not change active playback or authorization. Release browser resources. Chat, voice and membership unaffected. Completed video cannot be discarded. No manual pause/resume upload controls.

## Configuration (121)

Deployment environment variables, validated at initialization; client values exposed via Vite where appropriate and shared limits consistent with Worker configuration.

| Variable                         |    Default |
| -------------------------------- | ---------: |
| VIDEO_SEGMENT_DURATION_SECONDS   |          6 |
| VIDEO_INITIAL_BUFFER_SECONDS     |         60 |
| VIDEO_UPLOAD_CONCURRENCY         |          4 |
| VIDEO_UPLOAD_MAX_RETRIES         |          3 |
| VIDEO_MAX_FILE_SIZE_BYTES        | 2000000000 |
| PLAYBACK_REPORT_INTERVAL_SECONDS |          5 |

2 GB decimal default is configurable; not a guarantee of browser processing success. No room-level settings.

## Subtitles (122)

Convert selected embedded text track to WebVTT; upload captions.vtt. Load separately through authorized Worker media endpoint using native text track API. Disabled by default, independent local toggle and timing. No server preferences or subtitle events. Subtitle failure must not interrupt video.

## Errors (124)

| Failure                 | Recovery                            |
| ----------------------- | ----------------------------------- |
| FFmpeg initialization   | Retry initialization                |
| Unsupported file/codec  | Select another file or track        |
| Segmentation            | Retry or discard                    |
| Segment upload          | Automatic retries then manual retry |
| Playlist upload         | Retry publication                   |
| Media retrieval         | Retry transient failures            |
| Playback initialization | Manual retry                        |
| Decode incompatibility  | Display incompatibility message     |
| Autoplay blocked        | Manual play button                  |

Isolate failures to affected participant/feature. Viewer failures never alter authoritative playback. Actionable messages; technical diagnostics in browser console. No alternative quality or transcoding fallback.

## Acceptance criteria

- Compatible input is stream-copied and fully segmented before upload begins.
- Out-of-order upload completion never exposes gaps in the playlist.
- Server starts playback once at threshold, including host as recipient.
- Independent viewer controls and buffering do not change room state.
- Interrupted uploads retain playable media and retry without repeating successful segments.
- Completion trusts client report; discard resets playback and allows immediate replacement during cleanup, including retries.
- Late join/reconnect follows snapshot rules; subtitle failure and video failure do not disrupt chat or voice.
- Default 2 GB limit is configurable and enforced consistently.

## Open technical items

Verify codec/container combinations, browser memory feasibility, native HLS/text-track authentication, signed URL lifetime and cleanup safety. Exact retry delays and runtime configuration delivery mechanism remain unspecified. No implementation or compatibility tests have been performed in this planning phase.
