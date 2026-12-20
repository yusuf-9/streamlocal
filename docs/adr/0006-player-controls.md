# Media Chrome player controls

Accepted 2026-12-20 by the owner's instruction to implement the proposed player UI.

Use Media Chrome for presentation and local media controls around the existing
HTML video element. Keep HLS.js as the sole streaming engine. PlaybackSession
remains responsible for room commands, published seek limits, synchronization
and authenticated text tracks. Disable duplicate shortcuts and gestures.
Keep the video viewport fixed while the toolbar and subtitles change.

This adds a browser dependency. Verify custom element focus, room command
routing and caption clearance in the browser on upgrades.
