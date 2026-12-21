# Independent video cleanup

Approved by the owner on 2026-12-21. One release slice covering M3 discard and recovery, M4 playback isolation and M6 room UX.

## Decision

The room may retain multiple discarded videos while exactly zero or one video is active. An incomplete video stops occupying the active slot when the discard transaction commits. A completed video remains nonreplaceable. The host can select and upload the next video immediately and playback starts by the existing threshold rule.

## Implementation plan

1. Update the shared contracts first. Identify the target video for delayed playback commands, reports and events. A discard acknowledgement and notification identify the retired video. Only the active video may appear in snapshots or authorize playback, upload or media access.
2. Migrate Room SQLite transactionally. Preserve existing data, including rooms already discarding. Replace uniqueness on videos.room_id with a partial unique index for ACTIVE videos. Record lifecycle and discarded_at. Keep one upload per video and retain its latest sweep deadline. Add nullable video references to room_playback and cleanup_tasks. Backfill pending video tasks from their exact prefixes. Preserve room-wide and voice tasks.
3. Scope every video and upload query to the intended lifecycle and ID. Reject stale commands, including retries of retired starts. In one transaction retire the incomplete video and upload, enqueue durable deletion of its exact prefix and reset playback. Clear participant reports and notify the room after commit. Never send a second playback reset from a cleanup callback.
4. Delete the retired prefix promptly and sweep again five minutes after the last grant expires. Retry failures with existing durable backoff. Atomically remove only the matching retired records and task after successful cleanup. Preserve independent deadlines through hibernation, multiple discards and room termination. Never purge the room while cleanup remains outstanding.
5. Reset the client's old job, player and controls on committed discard. Keep confirmation and retry on failure. Return the picker to the host and the waiting state to guests without waiting for R2. Late replies and old cleanup must leave a replacement untouched.

## Acceptance and release

Start with failing regression coverage. Exercise migration from populated version 7, single-active enforcement, repeated discard and replacement, old media denial, delayed commands, provider failure and recovery, late writes, alarm recovery, termination and replacement playback. Use local bindings and mocked providers only. Run unit, integration and Playwright suites serially with one worker. Record actual evidence in the conformance matrix.

An independent reviewer must approve the implementation after any fixes. Commit the slice, merge to main, bump the patch version, push and deploy the production build. Code that assumes one physical video row is unsafe to roll back to after migration.

## Deployment compatibility

Schema version 8 migrates each room when it opens. Refresh tabs opened before deployment to load the updated playback messages with video IDs and the combined discard notification. If a release issue appears after rooms migrate, ship a corrective build that understands version 8 and filters by active video.
