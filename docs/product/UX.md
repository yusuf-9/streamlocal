# Watch Party — UX and Interface Design

Status: Approved requirements (decisions 70–76). This specification defines interaction and layout, not final visual styling.

## 1. Routes and navigation

| Route           | Purpose                                                                |
| --------------- | ---------------------------------------------------------------------- |
| `/`             | Landing page and embedded room creation form                           |
| `/about`        | Motivation, author, operation, limitations and open-source information |
| `/privacy`      | Privacy policy                                                         |
| `/terms`        | Terms of use                                                           |
| `/room/:roomId` | Admission and watch party interface                                    |

Public pages are statically generated and share a header and footer. The room route is client-side rendered and uses a dedicated layout without the public header or footer. The host names the room. Show its name on the invitation page and in the room header. Creation and admission require a display name and Turnstile. Successful admission replaces the join form without changing the room URL. Refreshing a room tab automatically revalidates the stored session and returns to the room without a rejoin prompt while server membership permits; a definitive rejection clears the stored session and shows the join form with a notice, and a missing, expired or terminated room shows the unavailable state. Explicit leave redirects to the landing page. Nonexistent, expired or terminated rooms show an unavailable state with a link home. No dashboard, settings page or dedicated creation page.

## 2. Room layout

Desktop: top bar across the room; main video area on the left; participant list above chat in the right sidebar. Chat and participant panels scroll independently. Video is the primary visual element.

- Top bar: copy invitation, microphone toggle, leave, host-only termination control.
- Main area: player, host upload interface, upload progress and expandable technical metadata.
- Show creation and expiration timestamps beneath the room name in the header.
- Mobile: player above tabs for participants and chat; support portrait and landscape. Participants is first and selected by default. Chat tab shows unread count while inactive.

## 3. Video selection and upload

1. Empty player offers drag-and-drop and file picker to the host.
2. Keep the picker visible and disabled during FFmpeg download, initialization and metadata inspection. Show status beneath it and allow retry after inspection failures.
3. Display file metadata and track selection controls even when only one track exists. Select one video, one audio if present (cannot intentionally omit audio), and optionally one embedded subtitle. Files without audio are accepted; files without video are rejected.
4. The host can remove the local file or confirm with Start upload. Offer Cancel processing while preparing the file and Discard upload once transfer starts. Both require confirmation. Once the room commits the discard, show the picker to the host and the waiting state to viewers. Cleanup runs in the background. If the request fails, keep recovery controls available.
5. Show preparation and upload progress separately from playable duration. The uploader sees acknowledged bytes and estimated transfer speed and time remaining when available. Show everyone when playback will start.
6. Playback starts automatically when sufficient media is available, subject to browser autoplay restrictions.

Viewers see a waiting state until playback is available. During playback, show progress in a compact strip with expandable technical information. On completion, show a file summary and notify the host once. Only the host sees upload, retry and discard controls when applicable. Discard requires confirmation. Chat and voice remain usable throughout processing and upload. Warn host that closing, refreshing or backgrounding the page may interrupt upload.

Player controls: play/pause, seek, current position and available duration, volume/mute, fullscreen, subtitle toggle where available. Controls hide after pointer or touch idle during playback, including inline playback on touch devices, and reappear on interaction. Viewer-only Sync with host control belongs in the player. Host playback commands propagate globally; viewer commands are local. Keyboard shortcuts for playback, seek, volume, mute and fullscreen must not interfere with chat typing. No speed, quality, picture-in-picture or download controls. Show filename, duration, resolution, video/audio codecs, original size, upload status/progress and available duration; technical details may be expanded.

## 4. Participant list

Each entry shows display name, host/self labels where applicable, connection status, microphone status, voice status, speaking indicator, playback timestamp and playback status (playing, paused, buffering or ended when applicable). The self row shows microphone publication progress. Remote rows wait for the speaker's publication, then show the viewer's own subscription progress, connectivity or failure. Two viewers can see different states for the same speaker. An SDP answer or track attachment alone cannot show a connected peer. Keep the microphone indicator independent of the receiver's connection.

Host first, others in admission order. Disconnected participants remain visible with reduced opacity and a reconnecting label. Count includes disconnected participants within grace. Extrapolate timestamps locally between server updates while appropriate; disconnected participants retain last known position. No context menus or moderation controls.

## 5. Chat

Chronological messages, newest at bottom, with sender name, timestamp and body. Enter sends; Shift+Enter inserts newline. Input expands to a fixed maximum height. Auto-scroll unless user has scrolled up; then show a new-message indicator that jumps to latest. Pending messages have reduced opacity; failed messages have retry controls. URLs open in a new tab. During disconnection, preserve visible history and unsent text in memory and disable input. System alerts are transient toasts outside chat, not persisted messages. Inactive mobile chat tab shows unread count.

## 6. Feedback and confirmations

| Situation                                | Treatment                                          |
| ---------------------------------------- | -------------------------------------------------- |
| Invite copied                            | Temporary toast                                    |
| Participant joins/leaves or host changes | Temporary toast                                    |
| Room connection lost                     | Persistent non-blocking banner                     |
| Voice connection fails                   | Inline error and retry                             |
| Playback fails                           | Player error overlay                               |
| File validation fails                    | Inline upload error                                |
| Upload interrupted                       | Persistent status and applicable recovery controls |
| Admission fails                          | Inline join form error                             |
| Room terminated/expired                  | Full-page unavailable state                        |

Require confirmation before host leaves, host terminates room, or host discards incomplete upload (including cancellation). Viewers leave without confirmation. Errors are specific, actionable, subsystem-local where possible, and do not expose technical internals.

## 7. Accessibility and preferences

- Light and dark themes, defaulting to system preference, with manual switching.
- Theme preference persists in localStorage. The room admission JWT and participant identity are kept only in the current tab's sessionStorage (with a page-memory fallback when storage is unavailable) for refresh revalidation and are cleared on leave, terminal room state, rejection or tab close; they are never stored in localStorage, cookies or URLs. Other room state remains in memory.
- Keyboard accessibility required for forms and video playback controls. Full WCAG 2.2 AA compliance is not a v1 requirement.
- Visible focus indicators, accessible labels, status cues beyond colour, tooltips for ambiguous icon-only controls, and respect for reduced-motion preference.
- English only; no internationalisation infrastructure in v1.

## 8. Deferred details

Final visual styling, exact responsive breakpoints, dimensions, typography, component implementation, shortcut key mappings, toast durations, input maximum height and exact error copy remain unspecified. Browser autoplay handling and media compatibility mechanisms require technical design. No additional product decisions are implied by this document.

## Usage and support (OQ-21)

After the landing page loads, show Rooms created, Videos played and Users joined under the hero. Show real zeroes and omit the group if totals are unavailable. The counts start at rollout and include repeat admissions, excluding reconnects.

Offer Report a bug in the public footer, at room entry and in the room header. The dialog asks what went wrong and offers an optional error reference. Prefill it when opened alongside admission error feedback. Explain the context collected and warn against private details. Preserve an unsuccessful draft for retry until dismissed. Confirm storage with a selectable reference. Routine rejections, permission denials, cancellations and recovered retries receive no automatic support reference.
