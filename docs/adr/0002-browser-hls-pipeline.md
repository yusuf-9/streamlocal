# ADR 0002: Browser HLS pipeline

## Status

Accepted for the room upload path. Deployed playback against private R2 is still unverified.

## Decision

Load the same browser builds the media prototype uses, and only after the host picks a file that is within the size limit:

- `@ffmpeg/ffmpeg` 0.12.10
- `@ffmpeg/util` 0.12.1
- `@ffmpeg/core` 0.12.6, single-thread ESM, fetched into blob URLs
- `hls.js` 1.5.17

The host probes with a WORKERFS mount, stream-copies the whole file to fragmented MP4 HLS (`init.mp4`, `seg_%03d.m4s`, optional `captions.vtt`), then requests signed PUT URLs for every output. In-progress playback constructs `hls.js` as `new Hls({ startPosition: 0, debug: false })`, loads the stable live playlist URL, and attaches the media element. The participant JWT is added only on same-origin Worker requests. Signed R2 URLs stay out of the playlist.

## Rationale

That sequence and those loader options are the prototype behavior already shown to play a growing private playlist. Pinning the same versions keeps the Worker, the wasm core, and the player on one contract.
