# Local Media Watch Party: v0.1 Product Spec

Working title. Status: draft for v0.1. Last updated: 10 Dec 2026.

## How to read this document

This is a product spec: features, user journeys, and rules of behavior. It is meant to be handed to an AI coding agent as the source of truth for _what_ to build.

Every rule carries one of two tags:

- **[Decided]**: the product owner explicitly chose this.
- **[Proposed]**: a sensible default suggested during refinement but not yet confirmed. Implement it, but treat it as easy to change, and flag it in code comments or the PR description so it can be reviewed.

Items that conflict with a **[Decided]** rule always lose to the **[Decided]** rule.

---

## 1. Product summary

A browser-based watch party for **local video files**. One person (the host) picks a video file on their own computer and streams it to friends. Everyone is in a voice call together. Playback is synchronized, and only the host controls it. Friends watch at the file's original resolution with no re-encoding of the video.

### Why it exists

Screen-sharing tools (Discord, Zoom, Meet) re-encode and cap video quality. Tools like Syncplay keep quality but require every viewer to already own the same file and offer no voice. v0.1 combines both: the host owns the file, viewers do not, quality is preserved, and voice chat is built in.

### Core promise (use this wording carefully in marketing copy)

> Watch your own video files together with friends, in original quality. Files up to 2 GB.

Do **not** advertise 4K, remuxes, or "any file". The promise only holds for files the app accepts.

### Platform

- **[Decided]** Browser only, for host and viewers. No installation.
- **[Decided]** Cloudflare is used for hosting and related services.

### Existing prototype (context for the implementer)

A prototype of the media pipeline already works: FFmpeg WebAssembly runs in the host's browser, the host selects tracks, the video is split into small segments, segments are uploaded to object storage, and viewers play them back through HLS playlists. v0.1 productizes this around rooms, voice, sync, and chat. This document does not redefine the pipeline.

---

## 2. Glossary

| Term         | Meaning                                                                       |
| ------------ | ----------------------------------------------------------------------------- |
| Room         | A shared space with a link, a voice call, a text chat, and at most one video. |
| Host         | The one participant who can load a video and control playback.                |
| Viewer       | Any non-host participant.                                                     |
| Participant  | Host or viewer currently in the room.                                         |
| Buffer       | Amount of video uploaded ahead of the current playback position.              |
| Dormant room | A room with no participants that has not yet expired.                         |
| Expiry       | The moment a room, its video, and its chat are permanently deleted.           |

---

## 3. Roles and permissions

| Capability                                | Host | Viewer |
| ----------------------------------------- | ---- | ------ |
| Load or replace the video                 | Yes  | No     |
| Choose audio and subtitle track           | Yes  | No     |
| Play, pause, seek                         | Yes  | No     |
| Mute or unmute own microphone             | Yes  | Yes    |
| Adjust movie volume (local)               | Yes  | Yes    |
| Adjust each person's voice volume (local) | Yes  | Yes    |
| Turn subtitles on or off (local)          | Yes  | Yes    |
| Send chat messages                        | Yes  | Yes    |
| Mute or remove other participants         | No   | No     |

- **[Decided]** No participant can mute or remove another participant in v0.1. See Known Risks.

---

## 4. User journeys

### 4.1 Landing page

- **[Decided]** The landing page explains what the app offers and has an input to create a new room. A user can also join an existing room.
- **[Decided]** Creating a room asks for the user's display name, then takes them directly to the room page as host.
- **[Proposed]** A Cloudflare Turnstile (or equivalent Cloudflare-mediated bot check) runs before a room is created, not merely on page load. See section 9.
- **[Proposed]** The landing page copy states the 2 GB limit and the 24-hour expiry.

### 4.2 Host creates a room and invites friends

1. Host opens the landing page, passes the bot check, enters a name, creates a room.
2. **[Decided]** Host lands on the room page and copies the room link.
3. **[Decided]** Host shares the link with friends through any channel they like.
4. **[Proposed]** The room page shows the expiry time ("This room is deleted on …") and the current participant count out of 12.

### 4.3 Viewer joins

1. **[Decided]** Viewer opens the link and provides only a display name. No account.
2. **[Proposed]** A join screen is always shown first, with a Join button. (Browsers require a click before audio can play, so this screen is needed anyway.) It contains:
   - name field
   - live microphone level meter
   - a clear "You will be live when you join" indicator
   - a short "Headphones recommended" note (echo from the movie into open mics is the most common failure)
3. **[Decided]** On joining, the microphone is accessed and the viewer is automatically placed in the voice call, **unmuted**.
4. **[Proposed]** If microphone access is denied or no microphone exists, the viewer still joins as a **listener**: they hear everyone, they cannot speak, and they see a banner explaining how to grant access. They are never locked out of the room or the movie.
5. **[Proposed]** If the room already has 12 participants, the viewer sees a clear "Room is full" screen. Participants who have disconnected and are still within a grace period (section 6) do not count toward the cap.
6. **[Proposed]** Late joiners land at the current playback position.
7. **[Proposed]** If two participants use the same name, the later one is shown with a suffix (for example "Sam 2").

### 4.4 Voice call

- **[Decided]** Everyone in the room is in the voice call. There is no way to be in the room without being in the call.
- **[Decided]** Participants can mute their own microphone at any time. Joining defaults to **unmuted**.
- **[Decided]** Maximum 12 participants per room.
- **[Proposed]** The participant list shows who is speaking and who is muted, so the room stays readable at 12 people.
- **[Proposed]** Each participant can lower or silence any single other person _for themselves only_.
- **[Proposed]** Movie volume and voice volume are separate controls.
- **[Proposed]** Echo cancellation and noise suppression are enabled on the microphone by default.

### 4.5 Host loads and streams the video

1. **[Decided]** The host chooses a local video file.
2. **[Proposed]** File size is checked immediately and before any processing. A file over 2 GB is rejected at once with a clear message ("This file is 4.3 GB; the limit is 2 GB").
3. **[Proposed]** If the file cannot be processed (unsupported format or codec), the host sees a plain-language error and can pick another file.
4. **[Decided]** The host selects **exactly one audio track and one subtitle track**.
   - **[Proposed]** The host may choose "No subtitles". In that case viewers see no subtitle control.
   - **[Proposed]** Only text-based subtitle tracks can be selected in v0.1. Image-based subtitle tracks are shown as unavailable with a short explanation, because showing them would require re-encoding the video and breaking the quality promise.
5. **[Decided]** The video is segmented and uploaded. Original resolution is preserved.
6. **[Decided]** Playback starts **automatically** once a fixed buffer is uploaded (about 2 minutes of video).
   - **[Proposed]** For videos shorter than the buffer, playback starts when the whole video is uploaded.
7. **[Decided]** Upload continues in the background while playback runs.
8. **[Proposed]** Everyone sees a shared progress indicator ("Uploaded up to 41:30").
9. **[Proposed]** After the first segments upload, if the measured upload speed is clearly below what the video needs, the host sees: "Your upload may be too slow for smooth playback; viewers may see pauses."
10. **[Proposed]** One video per room. If the host loads a new video, the previous video's segments are deleted immediately.
11. **[Proposed]** If the host tries to close the tab or leave while an upload is running, the browser warns them that leaving will cancel the upload.

### 4.6 Watching together

- **[Decided]** Only the host can pause, play, and seek.
- **[Decided]** Viewers control their own volume and subtitles (on/off), and their own microphone.
- **[Proposed]** The host's seek bar only allows seeking within the already-uploaded range, and visibly shows how much is uploaded.
- **[Decided]** If a viewer's connection stalls, **only that viewer** pauses. Everyone else keeps playing. When the stalled viewer has buffered again, they catch up to the host's current position.
- **[Proposed]** Resync details:
  - Small drift (a couple of seconds) is corrected quietly.
  - Larger drift triggers a jump to the host's position.
  - Viewers have a manual "Resync" button and a "Rewind 30s" shortcut to see what they missed.
  - The host sees a non-blocking indicator ("Sam is buffering"). Pausing for them is a human decision made over voice.
- **[Proposed]** If the uploaded video ahead of the playhead drops below a minimum (around 20 to 30 seconds), playback pauses for everyone with a "Waiting for upload" message, and resumes only when the full 2-minute buffer has refilled. This avoids constant start-stop stutter.

### 4.7 Text chat

- **[Decided]** The room has text chat, for people who do not want to talk.
- **[Decided]** Chat history is stored until the room expires, and late joiners (and returning participants) see all of it.
- **[Proposed]** Text only: no images, files, editing, or deleting in v0.1.
- **[Proposed]** Maximum message length and a per-person message rate limit.
- **[Proposed]** The room shows a notice that chat is kept until the room expires.

### 4.8 Leaving, returning, and expiry

- **[Decided]** When everyone leaves, the uploaded video is **kept until a fixed expiry** (about 24 hours), not deleted immediately. The room is _dormant_, not finished. Anyone with the link can return.
- **[Proposed]** The expiry clock starts when the upload finishes, and the expiry time is visible in the room. (Alternative: 24 hours from last activity. Friendlier, but weakens the cost ceiling.)
- **[Proposed]** A dormant room has no host. The first person to rejoin becomes host.
- **[Proposed]** Playback position is remembered, so returning participants resume where they stopped.
- **[Decided]** At expiry, the video, chat, and room are permanently deleted. An expired link shows a clear "This room has expired" page with a button to create a new room.

---

## 5. Host succession

- **[Decided]** If the host leaves, the **longest-present participant** is automatically promoted to host.
- **[Decided]** The original host does **not** get the host role back when they return.
- **[Decided]** Manual host transfer ("make someone else host") is **out of scope for v0.1**.
- **[Proposed]** Grace period: if the host disconnects while the upload is complete, promotion happens after about 30 seconds. If they reconnect within that window (for example after a refresh), they are still the host.
- **[Proposed]** Host identity survives a page refresh (the browser remembers it), so a refresh does not cost the host their role.

### If the host leaves before the upload finishes

The processing happens in the host's browser, so nobody else can finish the upload.

- **[Decided]** Playback pauses for a short grace period (about 2 minutes) for the host to return, then the partial video is discarded.
- **[Proposed]** During the grace period everyone sees a visible countdown ("Host disconnected, waiting 2:00"). No promotion happens during this window.
- **[Proposed]** If the host returns in time, playback resumes (and the upload continues, if the pipeline supports resuming).
- **[Proposed]** If the countdown expires, partial segments are deleted, the room returns to its empty state (no video), and the longest-present participant becomes host and must load their own file.

---

## 6. Limits summary

| Limit                                            | Value                           | Status   |
| ------------------------------------------------ | ------------------------------- | -------- |
| Participants per room                            | 12                              | Decided  |
| Maximum file size                                | 2 GB (make this a config value) | Decided  |
| Room, video, and chat retention                  | About 24 hours                  | Decided  |
| Initial buffer before auto-start                 | About 2 minutes of video        | Decided  |
| Host disconnect grace during upload              | About 2 minutes                 | Decided  |
| Host disconnect grace after upload               | About 30 seconds                | Proposed |
| Minimum buffer before "Waiting for upload" pause | About 20 to 30 seconds          | Proposed |
| Videos per room                                  | 1                               | Proposed |
| Chat message length and rate                     | Limited (values to be set)      | Proposed |
| Rooms created per IP per day                     | Limited (value to be set)       | Proposed |

---

## 7. Cost and abuse protection (product rules)

The goal is to stop bots and abusers from running up usage bills. A static landing page costs almost nothing; the expensive actions are creating rooms, uploading video, and joining voice.

- **[Decided]** Use a Cloudflare-mediated bot filter to keep bots out.
- **[Proposed]** Put the check in front of the costly actions, not just the landing page: room creation, upload start, and joining voice.
- **[Proposed]** Rate limits per IP: rooms created per day, chat messages per minute, join attempts.
- **[Proposed]** Hard product limits that cannot be bypassed: 2 GB per file, 12 per room, 1 video per room, 24-hour expiry. Worst-case cost per room is therefore one 2 GB file, watched by up to 12 people, stored for about 24 hours.
- **[Proposed]** Content safeguards, because anonymous users can upload video: rooms are unlisted with unguessable links; video segment URLs are short-lived and signed; everything is deleted at expiry; the site has a visible terms link and a way to report a room, and the owner can manually delete a room.

---

## 8. Error and empty states to design

| Situation                       | Expected behavior                                   |
| ------------------------------- | --------------------------------------------------- |
| File over 2 GB                  | Rejected immediately with size and limit shown      |
| Unsupported file or codec       | Plain-language error, host can pick another file    |
| Image-based subtitle track      | Shown as unavailable in the track picker            |
| Microphone denied or missing    | Joins as listener with a banner (Proposed)          |
| Room full                       | "Room is full" screen                               |
| Room expired                    | "This room has expired" page with create-new button |
| Host disconnected during upload | Countdown shown to everyone                         |
| Upload falls behind playback    | Pause for everyone with "Waiting for upload"        |
| One viewer stalls               | Only that viewer pauses, then catches up            |
| Bot check fails                 | Clear message and retry option                      |

---

## 9. Out of scope for v0.1

- Manual host transfer
- Host moderation (muting or removing participants)
- Multiple audio tracks or per-viewer track choice
- Image-based subtitle tracks
- Files larger than 2 GB, 4K and remux support
- User accounts, login, or payments
- Playlists or queues (one video per room)
- Chat images, files, editing, deleting, reactions
- Recording
- Native mobile or desktop apps
- Room discovery or public rooms

---

## 10. Known risks

1. **No moderation tools.** With open links, up to 12 people, unmuted joins, and no way to remove anyone, a single disruptive person can ruin a room. The only remedies are local mute, local volume, or everyone leaving. Revisit "host can remove people" immediately after v0.1; it will likely be the first request from real users.
2. **2 GB limit rejects many real files.** Many 1080p files people own are 4 to 10 GB. Rejection messaging and honest landing-page copy are essential. A higher limit (possibly tied to accounts or a paid tier) is the first post-v0.1 item to consider.
3. **Host upload speed.** If the host's upload is slower than the video's bitrate, viewers will see pauses. The in-app warning (4.5, item 9) reduces surprise but cannot fix it.
4. **Voice at 12 people.** Always-on open mics create noise and echo. The mic check, headphone nudge, speaking indicators, and per-person volume controls are the mitigation.
5. **Anonymous uploads.** Users can upload arbitrary video. The safeguards in section 7 are mandatory, not optional.

---

## 11. Technical constraints implied by the product decisions

These are not feature definitions, only constraints the product decisions place on implementation:

- Voice for up to 12 people needs a relay-style design; a design where every participant connects to every other participant will not hold up at this size.
- The host's browser is the processing pipeline, so closing the host's tab stops the upload.
- Room state (participants, host role, playback position, expiry, chat) must survive everyone leaving and returning for the duration of the room's life.
- Host identity must survive a page refresh.
- All limits in section 6 should be configuration values, not hard-coded.

---

## 12. Open questions

These are not yet decided:

1. Does the user name a room, or is a random unguessable ID generated? Can a user join by typing a code, or only by following a link?
2. Exact values for rate limits and message-length limits.
3. Expiry clock: from upload completion (proposed) or from last activity?
4. What does the landing page say beyond the core promise, and does it need a demo or screenshots?
5. Are display names remembered in the browser for returning users?
6. Can a host replace the video mid-session, and what do viewers see during the swap?
