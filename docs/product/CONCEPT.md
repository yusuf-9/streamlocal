# Watch Party — Product concept

Status: consolidated draft for owner review, based on the original planning document and decisions 1–59.

## Problem and offering

Watching local videos together remotely is cumbersome: screen sharing can degrade quality and synchronization tools often require everyone to possess the same file or subscription. Watch Party lets one host share a local video in a private, temporary browser room with text chat and audio conferencing. The host processes the video into HLS in the browser and uploads it to Cloudflare R2; participants play the uploaded media independently, with host-authoritative playback commands and optional manual synchronization.

## Audience and value proposition

Friends, couples, small and large communities, and anyone wishing to share a local video. This is a watch party, not a broadcast platform. Core value: preserve original encoded video and audio quality without re-encoding; only the host needs the source file; accountless, installation-free access; social interaction; ephemeral private rooms. Actual capacity and compatibility are bounded by deployment and browser capabilities.

## Product principles

- Prioritize video quality, reliability, ease of use, synchronization and operational efficiency, in that order. Privacy and security are mandatory.
- Stream-copy selected video and audio tracks; preserve encoded quality, resolution and frame rate. Reject incompatible files rather than transcode. Remuxing and segmentation are permitted.
- Free, open-source software under MIT; an official free public instance and documented self-hosting on a user's own Cloudflare account. No infrastructure-agnostic deployment requirement for v1.
- Browser-only, responsive desktop and mobile experience. No artificial device restrictions; browser, hardware and network capabilities determine feasibility.
- No accounts, profiles, public discovery, advertising, third-party tracking or permanent video/chat library. Room content is accessible only to admitted participants. Users are responsible for their rights to shared content.
- Fixed deployment resource limits; exact file size, participant count and concurrent room limits are deferred. Rooms last 24 hours at most.

## Scope and long-term boundaries

The product remains focused on lightweight, accountless local-video watch parties. No accounts, persistent libraries, third-party streaming or broadcast expansion. V1 excludes native apps, video calls, recording, moderation controls, queues of videos, replacement of completed uploads, and application-level rate limiting. See [PRD.md](PRD.md) for detailed behavior.

## Success criteria

A nontechnical user can create and join a room easily; only the host needs the source; compatible selected video/audio streams are never re-encoded; playback commands and manual synchronization work reliably; voice and chat remain usable; resource limits are enforced; room content is deleted on termination or expiry; self-hosting is documented. Original draft targets of a few minutes to first playback for typical files and about one second for playback command propagation remain provisional until measurable test conditions are defined.

## Constraints

Cloudflare stack: Workers, Durable Objects, WebSockets, R2, SFU, TURN and Turnstile. Static SEO-friendly public pages and a client-rendered room. Existing browser segmentation prototype is the starting point, not proof of full compatibility or scalability.
