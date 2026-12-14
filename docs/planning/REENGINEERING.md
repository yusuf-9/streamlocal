# Streamlocal reengineering plan

Phase 0 · 2026-12-14 · Baseline commit `f12e2b1` on `feat-product-reengineering`

## Why we are revisiting the project

Streamlocal began as a prototype. We built room admission, chat, audio and video before we had a settled product concept or a shared model for how these features interact. Some flows broke, and others now do exactly what their original tests expect while violating the requirements agreed during planning.

The [product concept](../product/CONCEPT.md) gives us a clear goal. A host can invite people to a private, temporary room, chat and talk immediately, then share a compatible local video without re-encoding it. Only the host needs the file. Participants can watch independently, follow host commands and manually sync. The room and its contents are removed on termination or expiry.

We will bring the existing project into conformance one user flow at a time. Keep code that demonstrably meets the requirements. Replace incompatible behavior, including the tests that require it. Use the [decision register](DECISIONS.md) to resolve superseded wording and the [conformance matrix](CONFORMANCE.md) to track the evidence behind each requirement.

## What the review found

The most important mismatch is the meaning of leaving a room. The [browser hook](../../src/modules/room/hooks/use-room-socket.ts) sends leave during page unload. The [server](../../worker/core/rooms/directory.ts) can then restore a departed participant. An [existing test](../../worker/core/rooms/index.test.ts) even expects a refreshed host to reclaim ownership from a successor.

Under the [domain rules](../product/DOMAIN.md), explicit leave permanently ends that identity. Refresh starts a new application instance requiring fresh admission. The previous identity reserves its name, slot and host role for up to two minutes after an unexpected disconnect. Only the original running instance can reconnect with its in-memory token. Getting that distinction right determines who can terminate a room, control playback or resume an upload.

| Area                   | Observed in the baseline                                                                                                                                                                                                                      | Implication                                                                                                                       |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Admission and identity | [Creation](../../worker/core/server/routers/rooms/index.ts) already verifies Turnstile once and admits the host, but uses the old route and response. The [session store](../../src/common/services/session-store.ts) persists the JWT.       | Preserve the single verification. Replace the contract and remove refresh restoration and renewal.                                |
| Realtime and storage   | The [socket client](../../src/modules/room/services/room-socket.ts) puts credentials in the URL. [SQLite](../../worker/core/rooms/schema.ts) stores feature data as JSON records.                                                             | Establish authenticated sockets, normalized transactions and recovery after Durable Object eviction before adding feature events. |
| Chat                   | [Chat storage](../../worker/core/rooms/chat.ts) trims history and omits the client message ID from persisted messages.                                                                                                                        | Prove that a lost acknowledgement followed by retry creates exactly one message.                                                  |
| Voice                  | [Audio conferencing](../../src/modules/room/services/audio-conference.ts) separates publishing and receiving across two connections.                                                                                                          | Verify the provider contract before moving to one connection and one SFU session per participant.                                 |
| Video                  | [Uploads](../../src/modules/room/services/video-upload.ts) run sequentially. [Host removal](../../worker/core/rooms/video.ts) can delete incomplete media. [Captions](../../src/modules/room/services/hls-session.ts) use a token in the URL. | Test ordered publication under concurrent uploads, partial media retention and authenticated retrieval.                           |

### Evidence we can reproduce

On 2026-12-14, a clean export of the baseline using Node 24.24.0 and the locally installed dependencies passed `npm test` (101 tests in 27 files), `npm run typecheck`, `npm run lint` and `npm run build`. The build warned about chunk size. `npm run format:check` reported 20 files. The [pre-commit hook](../../.husky/pre-commit) runs only `npm test`. The [test configuration](../../vitest.config.ts) substitutes a local fake for the Workers runtime.

The [validation register](OPEN_QUESTIONS.md) describes earlier M0 and M1 work on another revision. The cited M1 branch was absent from local branches and worktrees. This checkout lacks the integration and Playwright suites described there. Use those notes to identify cases worth reproducing. Verify any recovered implementation against the current requirements before crediting it. No browser, live provider or deployment acceptance was performed in this review.

## Phase 0 and the next steps

Phase 0 begins with the baseline and planning review in **M0.1–M0.2**. The [task breakdown](TASKS.md) owns task IDs and acceptance criteria. This overview records the rationale and recommended sequence. It does not close any pending decisions or certify M0.

1. **Reconcile the baseline (M0.1–M0.2).** Review C-01 through C-06 in the matrix. Record the agreed layout, role of the reference playbooks, working plan, milestone order and scope of the [UI shell](../adr/0001-m0-shell.md). Correct misleading evidence such as the local hook status and distinguish the old creation route from a separate join request.
2. **Make the checks reproducible (M0.3–M0.4).** Align public and private configuration, defaults and validation. Establish local Workers tests with real SQLite, WebSockets and R2, mocked providers, controllable time and isolated Playwright participants. Keep baseline formatting fixes separate from behavior changes.
3. **Establish the shared foundation (M0.5–M0.12).** Define shared Zod contracts first. Add transactional migrations, memory-only identity, room-bound authorization, authenticated transport and the route shell. Remove each superseded path as its replacement lands. Demonstrate the foundation with local tests and a production build before M0 review.

## Feature order and acceptance

| Order | Milestone                      | What we need to demonstrate                                                                                                                                                                      |
| ----- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1     | M1 · Rooms and realtime        | Two isolated browsers can create, join, receive the first snapshot, reconnect, leave and observe host succession. Termination and expiry revoke access and cleanup survives retries.             |
| 2     | M2 · Chat                      | Late joiners receive full history. Reconnect preserves drafts and reconciles pending messages without duplicates.                                                                                |
| 3     | M5 · Voice                     | Participants can talk or listen before any upload. Mute survives recovery. Verify real SFU and TURN interoperability separately from mocked signaling.                                           |
| 4     | M3 · Video upload and delivery | Validate media fixtures, stream-copy selected tracks, publish a gap-free playlist and start playback once at 60 seconds or completion. Prove recovery and safe cleanup after outstanding writes. |
| 5     | M4 · Playback                  | Host commands reach everyone. Viewer controls remain local. Test manual sync, buffering, late joins, subtitles and end-of-video behavior.                                                        |
| 6     | M6 · UX and release            | Verify public pages, accessibility, mobile layouts, browser compatibility, failure isolation, cleanup and self-hosting instructions. Audit every matrix row.                                     |

Rooms and realtime share a milestone because HTTP admission reserves a participant, the first authenticated socket establishes presence, and socket events determine departure and succession. Chat then exercises delivery and recovery before voice adds external signaling. Voice comes before video because a room must be useful while the host is still choosing a file.

**First M1 walkthrough.** Create a room and admit a second participant. Drop the host connection and restore it within grace without another challenge. Then explicitly leave as host. Verify that the viewer becomes host, the old token is rejected and the old name is immediately available. Repeat with a connection that never opens and advance the clock through grace expiry. These cases distinguish admission, disconnection and permanent departure.

## How we will measure progress

For each slice, select the affected matrix rows and write a failing test for the required behavior. Change shared contracts, implement the server rule, then wire the client. Remove obsolete routes, messages, state and tests in the same slice. Follow the [agent guide](../../AGENTS.md) and [testing strategy](../engineering/TESTING.md) for quality checks and reporting.

Record the revision, commands, results and dated manual checks with the environment used. Review each milestone before moving on. Keep unresolved provider or browser behavior in [open questions](OPEN_QUESTIONS.md). Full conformance means every applicable requirement has verified evidence. Report owner-approved limitations separately so the remaining gaps stay visible.
