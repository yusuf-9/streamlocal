# Phase 0–3 functional audit

Status: findings only. Nothing in this list is fixed.

This session was a functional audit of the implemented product (phases 0–3: scaffolding, rooms, voice, chat). Phase 4 (browser FFmpeg, private R2 upload, shared HLS playback) and phase 5 (release readiness) are out of scope. Do not start them.

Last reviewed commit: `1cf5527` (behavior-preserving quality refactor). Do not redo that refactor. The room Durable Object is a coordinator over `worker/core/rooms/membership.ts`, `directory.ts`, `audio-session.ts`, `chat.ts`, and `socket.ts`. Durable Object failures are encoded in `worker/utility-types/coded-error.ts` and rehydrated in `worker/core/rooms/service.ts` `execute`. `CustomError.detail` is the human message; `Error.message` is the transport payload. On the client, voice playback and speaking detection are separate services, chat and voice controls are prop-driven, socket sends go through the shared schemas, and chat failures are codes mapped in `src/modules/room/messages.ts`.

`docs/implementation-plan.md` has uncommitted local edits. Do not revert or commit that file. Do not commit unless asked. Do not build inside `reference/` or `test-apps/streamlocal-app`. Use `reference/client-reference` and `reference/server-reference` for structure, and `reference/voice-conference-prototype` only for voice behavior.

Product behavior is `docs/concept.md` and `docs/implementation-spec.md`. When they conflict, a **[Decided]** rule wins. Implementation rules are `docs/coding-guidelines.md`.

## How to fix

Fix one bug at a time. Write a failing test first, then the smallest change that makes it pass, then refactor. Before calling a fix done, run:

```bash
npm run typecheck
npm run lint
npm run format:check
npm test
```

Do not redesign the architecture. Do not add a service, framework, or major dependency without an ADR. There is no Testing Library or browser component runner (`vitest` environment is `node`, include is `worker/**/*.test.ts` and `src/**/*.test.ts`). Put behavior tests on pure functions, the room store, the Durable Object (`worker/core/rooms/index.test.ts`), and the HTTP server (`worker/core/server/index.test.ts`). The `Room` constructor already accepts an injected clock as its third argument; socket close and alarms use that clock, while membership methods take an explicit `now`.

A test that locks the wrong behavior must be changed to the spec behavior as part of the fix. Say so in the test name. Do not keep the old assertion.

## Bug 1 — Live chat deletes earlier messages

**Broken outcome.** A person who is not the sender sees each new live message replace the chat, including history loaded on join. The second message from anyone else removes the first. A late joiner’s loaded history disappears as soon as one new message arrives. The sender’s own optimistic message can survive one round trip, then disappear when someone else speaks.

**Where.** `createRoomStore` → `applyChatMessage` in `src/modules/room/store/room.store.ts`.

When `clientMessageId` is omitted, this filter treats every confirmed row as the pending row and deletes it:

```ts
state.chatMessages.filter((item) => item.clientMessageId !== clientMessageId);
```

Confirmed rows are stored as `{ message }` with no `clientMessageId`. Pending rows use the client id. `undefined !== undefined` is false, so confirmed rows are removed. `RoomChat.sendForParticipant` in `worker/core/rooms/chat.ts` adds `clientMessageId` only on the sender’s socket. Everyone else receives `chat:message` without it. `RoomSocketService` in `src/modules/room/services/room-socket.ts` passes that through to `applyChatMessage`.

**Tests.** `src/modules/room/store/room.store.test.ts` “reconciles optimistic chat and live history without duplicates” only covers the sender path (pending → ack with `clientMessageId` → `setChatPage`). It does not lock this bug, and it does not cover two live messages with no client id. Add that case first and watch it fail: history page of message A, then live message B with no `clientMessageId`, and the store must contain both.

**Fix.** Remove a pending row only when `clientMessageId` is a string. If the server id is already present, do not append it. Keep the sort.

**Related, same store.** `RoomSocketService.open` refetches history on every socket open and calls `setChatPage`, which overwrites `chatCursor`. After the user has loaded older pages, reconnect puts the “Load older” cursor back on the latest page. Fix the wipe first. Then, if still wrong, do not move the cursor backward when older rows are already in the store.

The same `open` handler uses `.catch(() => undefined)` on that history fetch, so a reconnect that fails to load history is silent. Initial load in `useChat` does surface `HISTORY_UNAVAILABLE`. Surface the reconnect failure through the store instead of swallowing it.

## Bug 2 — Refresh takes the host role away

**Broken outcome.** The host refreshes the tab while someone else is in the room. The other person becomes host immediately, and within the 30-second restore window the original host comes back as a viewer. Spec release criterion (`docs/implementation-spec.md` section 11): the room and the host survive a page refresh. Concept proposed rule, confirmed by that criterion: host identity survives a refresh. The original host must not get the role back after succession is final (grace expired, or they join again as a new participant).

**Where.**

- `useRoomSocket` in `src/modules/room/hooks/use-room-socket.ts` calls `socket.leave()` on `beforeunload` and on `pagehide` when `event.persisted` is false. Refresh fires those events.
- `RoomSocket.leave` → `ParticipantDirectory.departParticipant` removes them at once and `promoteHost` runs.
- `ParticipantDirectory.reviveDepartedParticipant` puts them back only inside `DEPARTED_RESUME_WINDOW_MS` (30 seconds, `worker/core/rooms/records.ts`). If any current participant has `role === "host"`, it forces the returning host to `"viewer"`.

Explicit Leave is different and should stay different. `RoomsApi.leaveRoom` in `src/common/api/rooms.ts` clears the tab session token after a successful HTTP leave, so that person cannot revive. A later visit is a new join and must not reclaim host. The server cannot tell HTTP leave from the pagehide socket leave; both call `departParticipant`. Reclaiming host is safe because it is only reachable while the same token still exists, which is the refresh case.

**Tests.** `worker/core/rooms/index.test.ts` “restores a participant that departed within the refresh window” locks the wrong behavior: after `leave(host)` and `restore(host)` inside the window it expects `hostParticipantId` to be the viewer. Change that assertion so the restored host is host again and the interim host is a viewer. “does not restore a participant after the refresh window” is correct (`SESSION_INVALID` at `now === leave + 30_000`). Keep that.

**Fix.** In `reviveDepartedParticipant`, if the departed participant’s role is host, demote the current host to viewer, broadcast `participant:updated` for that person, and write the returning participant as host. Preserve `joinedAt` (already stored on the departed record) so longest-present order does not reset. Do not let a brand-new `join` copy the old host id or role.

## Bug 3 — Host succession skips a longer-present reconnecting person

**Broken outcome.** The host’s two-minute reconnect grace ends. A newer person who is still connected becomes host, while an earlier person who is still inside their own grace period stays a viewer. If nobody else is `active`, promotion promotes nobody and the room has no host until someone happens to reconnect (`activateParticipant` then assigns host to whoever connects first, not the longest-present person).

**Where.** `ParticipantDirectory.promoteHost`. It skips every record whose `presence !== "active"`. `RoomSocket.webSocketClose` sets the host to `presence: "reconnecting"` and a `reconnectDeadline` of `now + reconnectGraceSeconds` (configured, 120 seconds). `ParticipantDirectory.pruneExpired`, called from `alarm`, deletes the host after that deadline and then calls `promoteHost`.

Spec (`implementation-spec.md`, departure section): after the host’s reconnect window, promote the longest-present eligible participant. Explicit leave already says the successor is the longest-present active participant, and that path is fine. Grace expiry must consider everyone who still holds a slot, including `reconnecting` people whose deadline is still in the future. Do not promote someone whose deadline has already passed but who has not been deleted yet in the same `pruneExpired` loop. `joinedAt` / record `createdAt` is the succession clock and must stay stable across reconnects (it already does via `recordCreatedAt`).

**Tests.** No test covers `webSocketClose` plus `alarm` succession. The explicit-leave test in `index.test.ts` (“transfers host role on explicit leave”) is correct and must keep passing. Add a clock-injected test: host joined first, early viewer disconnects, host disconnects, alarm fires only the host’s deadline, and the early reconnecting viewer becomes host ahead of a later active viewer. Also assert that before the deadline the original host id is unchanged (`restore` on the still-active viewer is enough; do not `restore` the reconnecting people or `activateParticipant` will clear their grace).

**Fix.** In `promoteHost`, walk participants by `createdAt` ascending and take the first one that is still in the room (`reconnectDeadline === null` or `reconnectDeadline > clock()`).

## Bug 4 — A missing room is reported as expired

**Broken outcome.** Joining or restoring a session for a room id that was never created returns 410 `ROOM_EXPIRED` and the copy “This room link has expired.” The pre-join status call for the same id correctly returns 404 `ROOM_NOT_FOUND` / “This room link is invalid.” The join screen then follows the 410 code and can show the expired page (`useRoomEntry` sets `kind: "expired"` on `ROOM_EXPIRED`).

**Where.**

- `RoomMembership.join`: `if (!room || room.status !== "active" || room.expiresAt <= now)` throws 410.
- `ParticipantDirectory.authenticatedParticipant` uses the same condition, so restore, renew, chat, and voice on a missing room also say expired.
- `RoomMembership.getStatus` already returns 404 when `readRoom()` is null. Keep that.

An existing room with `status === "expired"` or `expiresAt <= now` must stay 410 `ROOM_EXPIRED`.

**Tests.** None lock the missing-room join. `index.test.ts` “enforces capacity and reports expired rooms distinctly” only checks `getStatus` after real expiry. Add `join` and `restore` against a Durable Object that was never created, expecting 404 `ROOM_NOT_FOUND`. Keep a real expired room on 410.

**Client.** `SESSION_ENDED_CODES` in `src/modules/room/services/room-socket.ts` includes `ROOM_EXPIRED` but not `ROOM_NOT_FOUND`. After the status code is fixed, a socket reconnect against a missing room will retry forever unless `ROOM_NOT_FOUND` ends the session the same way.

## Bug 5 — SFU failures are replaced with one hardcoded error

**Broken outcome.** A failed Cloudflare Realtime call (network error, HTTP 401, HTTP 429, HTTP 500) becomes a generic `Error("Realtime SFU request failed.")`. The response body is dropped, which is correct, and so is the status, which is not. The Durable Object does not convert that into `CustomError`, so `RoomService.execute` cannot rehydrate a code, and `errorResponse` returns 500 `INTERNAL` / “An unexpected error occurred.” The room cannot tell a bad app secret from an outage. An invalid JSON body is a separate generic error and is also not a coded failure.

**Where.** `CloudflareRealtimeSfu.request` in `worker/services/realtime-sfu.ts`. Callers are `RoomAudioSession.publishAudio`, `subscribeAudioLocked`, and `answerAudioSubscriptionLocked` in `worker/core/rooms/audio-session.ts`. Those run inside the Durable Object, so a typed error must be thrown as `CustomError` before it crosses RPC. `encodeCodedFailure` only survives in `Error.message`.

TURN already does this on the HTTP side: `CloudflareTurnCredentials` throws `TurnCredentialError` with `upstreamStatus`, and `RoomRouter.turnCredentials` maps it to 502 `TURN_UNAVAILABLE` and includes the HTTP status in the detail. Match that shape for the SFU. Do not include the response body or the app secret.

**Tests.** `worker/services/realtime-sfu.test.ts` “rejects unsuccessful SFU responses without leaking response bodies” locks the generic message. Keep the assertion that the body `"secret details"` is absent. Change the expected failure so the HTTP status is part of the error. Add a Durable Object or router test that a 503 from the SFU fetch becomes 502 `SFU_UNAVAILABLE` (not 500 `INTERNAL`) and that the detail names the upstream status. Map a track-batch validation error to 400, not 502.

## Bug 6 — Turnstile outages are reported as a failed bot check

**Broken outcome.** If `siteverify` returns a non-200 response, or the network fails, the user sees 403 `TURNSTILE_FAILED`: “The security check could not be verified.” That is the copy for a rejected challenge. A rejected token (`success: false`) should stay 403 and must not create or join a room. An upstream failure should be 503, with copy that the check service is unavailable and that they can retry. `verify` also lets `response.json()` throw, which becomes 500 `INTERNAL` instead of the same unavailable error.

**Where.** `CloudflareTurnstileVerifier.verify` in `worker/services/turnstile.ts` (`if (!response.ok) return false`). `RoomRouter.verifyTurnstile` in `worker/core/server/routers/rooms/index.ts` maps every `false` to 403.

The `catch` around `new CloudflareTurnstileVerifier` and `new CloudflareTurnCredentials` is empty and relabels every constructor throw as `TURNSTILE_NOT_CONFIGURED` or `VOICE_NOT_CONFIGURED`. `Config.getTurnstileConfig` / `getTurnConfig` throw `Error` whose message ends with `"configuration is incomplete."` Only that case is 503 not-configured. Anything else must propagate.

**Tests.** `worker/core/server/index.test.ts` “does not create a room when Turnstile rejects the challenge” locks 403 when `verify` resolves `false`. Keep that. Add a test where `verify` throws a dedicated upstream error and the response is 503, and `rooms.create` is not called. Add an adapter test that HTTP 500 from siteverify throws that upstream error and does not return `false`. No test covers the constructor `catch`.

## Bug 7 — Mute and listener state are overwritten

**Broken outcome.** Several different user actions collapse into “muted” or “unmuted” for the wrong reason.

- Creating a room and joining both store `microphoneMuted: true` (`RoomMembership.createRoom` and `join`), including when `microphoneAvailable` is true. Joining with a microphone is specified as unmuted.
- `RoomSocket.webSocketClose` forces `microphoneMuted: true` on an unexpected disconnect, so a chosen mute and a chosen unmute are both forgotten.
- `reviveDepartedParticipant` forces `microphoneMuted: true` on refresh restore.
- `RoomAudioSession.publishAudio` then forces `microphoneMuted: false` on every publish, including a republish after reconnect.
- `useAudioConference.enableMicrophone` in `src/modules/room/hooks/use-audio-conference.ts` always calls `socket.setMicrophoneMuted(false)` after publish.

Net effect: a refresh or reconnect publishes the microphone unmuted, even if the person had muted themselves. A listener (`microphoneAvailable: false`) is also stored as muted, which is fine, but a person with a mic is stored as muted until publish, so the roster shows them muted during connect.

**Where.** The functions named above. `worker/core/rooms/records.ts` also defaults `microphoneMuted` to `true` in `roomParticipantSchema`.

**Tests.** `worker/core/rooms/index.test.ts` audio test expects the host to be `microphoneMuted: false` after the first `publishAudio`. That outcome is right for a first publish of someone who joined unmuted. It does not lock “republish clears an explicit mute.” Add: publish, `updateMicrophoneMute(token, true)`, publish again (reconnect), and expect `microphoneMuted: true`. Add: join with `microphoneAvailable: true` and expect `microphoneMuted: false` before publish; join with `false` and expect a listener who is not shown as a live mic.

**Fix.**

- `microphoneAvailable === true` → start `microphoneMuted: false`.
- `microphoneAvailable === false` → listener, `microphoneMuted: true`, and do not require a publish before they are in the room.
- Host create has no mic flag on `POST /api/rooms`. Leave the host unmuted by default (`false`) so the first publish does not have to overwrite a placeholder `true`. If capture later fails, the client stays in listener mode locally (already implemented in `VoiceControls` when `micDenied`).
- `publishAudio` must not assign `microphoneMuted`.
- `webSocketClose` and `reviveDepartedParticipant` must not assign `microphoneMuted`. Clearing `audioSessionId` and `isSpeaking` on disconnect is correct.
- After publish, the client applies the snapshot’s mute flag to the local track and sends that same value. It must not hardcode unmuted.

Do not treat “default unmuted on join” as “always unmute on every publish.”

## Bug 8 — A name freed by refresh can be taken, then duplicated

**Broken outcome.** Host “Sam” refreshes. `departParticipant` removes them from the live list but keeps a departed record for 30 seconds. Someone else joins as “Sam” and gets the unsuffixed name, because `uniqueName` only sees live participants. Sam’s refresh restores the original “Sam”. The room now has two people named Sam. Spec: the later person is shown with a stable suffix (`Sam 2`).

**Where.** `uniqueName` in `worker/core/rooms/utils.ts`, called from `RoomMembership.join` with `participants().map(displayName)` only. Departed names live in `DEPARTED_RECORD_TYPE` records until `DEPARTED_RESUME_WINDOW_MS`.

**Tests.** `index.test.ts` “creates the host, assigns unique names…” locks the correct live-list behavior (`Ada`, `Ada 2`). It does not cover the departed window. Add: leave Sam, join Sam before 30 seconds, expect `Sam 2`, restore the original, expect both `Sam` and `Sam 2`.

**Fix.** While the departed record is inside the resume window, include that display name in the names passed to `uniqueName`.

## Bug 9 — Room screens do not match the journeys

Judge the screens as a user. Voice and chat are implemented. The room page still tells people they are not.

**Landing (`src/modules/landing/index.tsx`).** Spec: the page explains local-file watch party, voice, the 2 GiB limit, and 24-hour deletion, and it offers create and join. Create and join exist. The limit and expiry are shown only if public config loaded (`formatBytes` / `formatDuration`). The headline is “Watch together.” and “Bring your own video and share the moment with friends.” It never says there is a voice call, or that friends do not need the file. `PublicConfigProvider` in `src/app/providers/public-config.provider.tsx` uses `.catch(() => undefined)`. If config fails, Create stays disabled (`useCreateRoom` disables the button when `!config`) and the page never says why.

**Create (`src/modules/landing/components/create-room-form/index.tsx`).** Name plus Turnstile is correct. After create, the host is taken to the room. The form does not say they will be the host or that the next step is copying an invite. That part is acceptable if the room page says it clearly. The room page does not.

**Join (`src/modules/room/components/room-entry/index.tsx` and `useRoomEntry`).** Spec journey: name, live microphone level meter, a clear “You will be live when you join” line, headphones note, then Join. On the click, request the microphone and join unmuted when permission is granted. If permission is denied or there is no microphone, still join as a listener and explain how to grant access. The screen has a name field, a static “Microphone access” note, and a headphones line. There is no level meter and no live-mic statement. `useRoomEntry` always calls `api.joinRoom(roomId, name, false, token)`. Every viewer is stored as `microphoneAvailable: false`. The mic prompt happens later in `useAudioConference`’s effect, after Turnstile and navigation, so it is not the join gesture. `MicrophoneService` is created in `RoomDependenciesProvider`, which already wraps `RoomEntry`, so the join handler can call `requestAccess()` on that same instance before the Turnstile await (start the `getUserMedia` call synchronously inside the submit handler, then await it). `useAudioConference` already reuses `microphone.currentStream()` when publishing. Host create runs before that provider exists; do not invent a second microphone singleton. The host’s existing in-room `enableMicrophone` effect can stay for the host. The viewer path is the one that must request the mic on Join and pass the real boolean.

**Full room.** `RoomEntry` shows a full-room card and a create-room action. The body says “participant limit” and the icon is the number, but the sentence never states the cap of 12 or tells them to retry when someone leaves. Spec: explain the 12-person cap and retry later. Use `status.maxParticipants`, not a hardcoded 12, in the sentence.

**Expired room.** The card’s action goes home to create a room, which is the required next step. The title is “This room has closed.” Spec copy is “This room has expired.” The expiry duration in the body is fine.

**In the room (`src/modules/room/components/room-view/index.tsx`).** The main stage says “Shared video and voice controls will appear here in the next phases.” Voice controls are buried in the people sidebar (`VoiceControls`). The stage should be the call: whether you are live, muted, or listening; the mute control; the listener banner with permission help when capture fails; headphones; expiry (“This room is deleted on …” is already there and should stay); invite copy (already there). Video playback is phase 4. Do not build a player. Do not leave a placeholder that says voice is missing. Chat already says history is kept until the room expires; keep that.

**Roster (`src/modules/room/components/person-row/index.tsx`).** Spec: the list shows who is speaking and who is muted, readable at 12 people. The status line is `Host` for every host, so a speaking, muted, or reconnecting host only says “Host”. A viewer never gets a “Muted” or “Listening” label; mute is a `◌` / `◉` glyph with a `title`. Replace that with visible text that can combine role and state, for example “Host · Speaking”, “Host · Muted”, “Host · Reconnecting”, “Guest · Listening”. Put the label in a pure function and unit test it. Per-person volume already renders for remote participants with an `audioSessionId`; keep it.

**Chat composer.** `ChatView` sets `maxLength={4000}`. The server default is 2000 (`CHAT_MAX_LENGTH`, `Config.validateApplicationConfig`). The error catalog in `src/modules/room/messages.ts` hardcodes “1 to 2000 characters.” `chatMessageSchema` in `src/shared/rest/schemas.ts` rejects text over 2000, while `chatRecordSchema` and the Worker config allow up to 4000. A deployment that raises `CHAT_MAX_LENGTH` above 2000 stores the message and the client drops the broadcast. Public config (`ConfigRouter`, `publicConfigSchema`) does not expose `chatMaxLength`. Expose it (it is not a secret), point the composer and `chatErrorText` at it, and raise the wire schema max to the config ceiling (4000) so the server remains the configured limit. `worker/core/server/index.test.ts` “exposes public limits without leaking secrets” asserts the exact JSON body; update that assertion. Do not log secrets.

**Tests.** No component tests exist, and none lock the placeholder copy. Add unit tests for the roster label function, for `capture`/`join` mic availability (a method on `MicrophoneService` or a small function next to the hook: granted stream → `true`, rejection → `false`, and the hook must pass that boolean into `joinRoom`), and for the public-config `chatMaxLength` field. There is no browser tool in this environment; after the UI change, say that the screens were not exercised in a browser.

## Bug 10 — Create, join, and TURN rate limits are not enforced

**Broken outcome.** Chat has a per-participant limit in `RoomChat.sendForParticipant` (`CHAT_RATE_LIMIT_COUNT` / `CHAT_RATE_LIMIT_WINDOW_SECONDS`, default 5 per 10 seconds). `InMemoryRateLimitFake` in `worker/services/limits.ts` is tested and never called. `POST /api/rooms`, `POST /api/rooms/:id/join`, and `POST /api/rooms/:id/turn-credentials` have no rate limit. Spec section 8 says to apply rate controls to those actions. The exact numbers are an open product decision (`implementation-spec.md` section 12, question 2; concept section 12, question 2). Do not invent a number and ship it as policy. If you wire the limiter, take the numbers from new validated Worker config with the same pattern as the chat limits, and document the chosen defaults as proposed. Chat is per participant, not per IP. The flow text says “per-participant/IP”; the implementation section says per-participant length and rate limits. Do not add an IP limiter unless you are already touching that code for a tested bug.

**Tests.** `worker/services/limits.test.ts` locks the fake, not the routes. No route test expects 429 on create or join.

## Checked, and not bugs

Do not “fix” these.

- Reconnecting members count toward the 12-person cap. `activeParticipants` keeps them until `reconnectDeadline`. That matches the decided spec. The concept sentence that said grace members do not count is proposed and loses.
- Live duplicate names already become `Sam 2` (`uniqueName`). The bug is only the departed-name window (bug 8).
- Explicit leave promotes the longest-present active participant immediately. The test “transfers host role on explicit leave” is the right behavior.
- A real expired room returns expired from `getStatus`. Only a missing room is mislabeled (bug 4).
- Turnstile `verify` returning `false` must stay 403 and must not create a room.
- TURN credential HTTP failures already keep `upstreamStatus` and map to 502 `TURN_UNAVAILABLE`. Do not collapse them back into a generic 500. The empty constructor `catch` in `turnCredentials` is the part that is wrong (bug 6).
- `RoomService.execute` rehydrates `slerr:v1:` payloads. New Durable Object failures must use `CustomError` so this keeps working. Do not throw plain `Error` for expected failures inside the DO.
- `subscribe` in `AudioConferenceService` assigns `subscriptionQueue = operation.catch(() => undefined)` so one rejection does not wedge the queue. The caller still receives the rejection. Leave that pattern alone.
- `RoomsApi.leaveRoom` clearing the token, and `RoomMembership.leave` returning without throwing on a bad token, match best-effort leave. Do not turn that into a hard error that blocks navigation.
- Capacity, session JWT in `sessionStorage`, and chat retention copy are in place. Chat pagination in `RoomChat.history` (newest page before the cursor, `nextCursor` on the oldest row of that page) is coherent. The broken merge is on the client (bug 1).

## Code quality — null checks standing in for a schema

This is separate from the behavior bugs above. Do it as its own pass, or while you are already in a function from those bugs. Do not mix it into a behavior fix in a way that hides the regression test.

The rule: data that crosses a boundary arrives as `unknown`. Parse it with a Zod schema and use the parsed type. A null check, `typeof` ladder, or `as { ... }` cast does not validate the payload. It only narrows a guess.

A null check is the right tool when the value is already a typed domain state and null means something specific: no reconnect deadline, no audio session, no loaded config yet, no socket yet. Do not delete those. The abuse is using null or optional access to avoid describing the shape.

### Unknown payloads parsed by hand

- `decodeCodedFailure` in `worker/utility-types/coded-error.ts` JSON-parses `Error.message`, then checks `!parsed`, `typeof parsed !== "object"`, and three `(parsed as CodedFailure).*` casts. Replace the body with a Zod object (`status`, `code`, `message`) and return `parsed.data` or null. Keep the prefix check.
- `parseProtocolMessage` in `worker/core/rooms/protocol.ts` rejects non-objects by hand, then reads version with `(value as { version?: unknown }).version`. The shared `clientToServerMessageSchema` already requires `version`. Use a small version schema (or the shared schema) so an unsupported version still returns `PROTOCOL_VERSION` and every other failure stays `INVALID_MESSAGE`. Delete the cast. `worker/core/rooms/protocol.test.ts` already covers this; extend it if the version branch would otherwise change.
- `CloudflareTurnstileVerifier.verify` in `worker/services/turnstile.ts` accepts the siteverify JSON after `result !== null`, `"success" in result`, and `result.success === true`. That is a schema, written as guards. Parse with Zod. This overlaps bug 6: a non-200 or a body that is not the siteverify object is an upstream failure, not `success: false`.
- WebSocket attachments are `deserializeAttachment() as { participantId?: string } | null` in `RoomSocket.webSocketClose`, `ParticipantDirectory.removeParticipant`, `ParticipantDirectory.socketParticipant`, and `RoomChat.sendForParticipant`. The attachment is persisted Durable Object state, so it is untrusted on hibernate/wake. Add one schema, for example `{ participantId: uuid }`, parse it once in a helper, and return `string | null`. Callers then compare ids. They should not use `attachment?.participantId`.
- `SessionService.verifyToken` in `worker/core/auth/index.ts` uses `typeof participantId !== "string"` after `jose` decode. Prefer a Zod payload schema (`type`, `roomId`, `participantId`) on the decoded claims. `readToken` / `readSocketToken` returning null for a missing header is a real absence, not this bug. Leave the null return; do not replace the Bearer regex with a chain of optional calls that hides a malformed header. A malformed `Authorization` value is an invalid token, not a missing one, if you touch this.

`readJsonBody` in `worker/utils/index.ts` correctly returns `unknown` and lets the route schema parse. Leave that. `JSON.parse(...) as unknown` is a type-level cast to `unknown`, which is fine. The bug is the next step being a hand-written guard instead of `safeParse`.

### Schemas that push null checks onto callers

`participantSchema` in `src/shared/rest/schemas.ts` marks `audioSessionId` as `.nullable().optional()` and `microphoneMuted` / `isSpeaking` as `.optional()`. After a successful parse the type is still `string | null | undefined` and `boolean | undefined`. `RoomAudioSession.listAudioPublications` and `subscribeAudioLocked` then filter `audioSessionId !== null` and cast `as string`, because `undefined` did not narrow away. `PersonRow` special-cases `microphoneAvailable === null` and treats a missing mute flag as a different state from `false`.

Make the wire schema match the records the server actually writes:

- `audioSessionId`: `string | null`, not also optional.
- `microphoneMuted` and `isSpeaking`: booleans, with defaults at the schema if old rows omit them (`roomParticipantSchema` in `worker/core/rooms/records.ts` already defaults both).
- `microphoneAvailable`: `boolean | null` is a real domain value (host create does not know yet). Keep the null. Do not also make it optional.

`roomStatusSchema` is one object with `snapshot`, `roomId`, `expiresAt`, `participantCount`, and `maxParticipants` all optional. `RoomEntry` then does `status?.participantCount ?? 0`, `status?.maxParticipants ?? config?.maxParticipants ?? 12`, and `status?.expiresAt ? ... : "soon"`. Split it into a discriminated union on `kind`:

- `joined` requires `snapshot`.
- `active`, `full`, and `expired` require `roomId`, `expiresAt`, `participantCount`, and `maxParticipants`.

The UI then reads those fields without `??` fallbacks. The hardcoded `12` in `RoomEntry` goes away with bug 9; this schema is why the fallback exists. Update `src/shared/rest/schemas.test.ts` and any server test that builds a status body.

### Do not “clean up” these null checks

- `reconnectDeadline === null` means the member is not in the reconnect grace. That is domain state.
- `audioSessionId === null` after the schema is `string | null` means “not published.” The filter stays; the `as string` goes away once the type narrows.
- Optional chaining on a socket, media stream, or `HTMLElement | null` ref (`socket?.close`, `challengeContainer.current?.replaceChildren`, `navigator.mediaDevices?.getUserMedia`) is a missing browser object, not an unparsed payload.
- `snapshot?.participants` in hooks before the room snapshot has loaded is a loading state. Replacing it with a schema will not help.
- Test doubles (`as unknown as Env`, `as unknown as WebSocket`) stay in tests.

When a filter is only there so the next line can cast, change the schema or the helper’s return type so the cast is unnecessary. Do not add another `!= null` to silence TypeScript.

## Suggested order

1. Bug 1, chat wipe. Small, tested in the store, users lose messages now.
2. Bug 2, refresh host reclaim. Change the locked test.
3. Bug 3, grace succession. New clock test.
4. Bug 4, missing room vs expired, including the socket stop code.
5. Bug 7, mute/listener defaults. Do this before the room UI so the roster text has honest state.
6. Bug 8, reserved display names.
7. Bug 5 and bug 6, SFU and Turnstile status codes. Keep response bodies out of errors and logs.
8. Bug 9, screens. Depends on 7 for truthful roster and listener state.
9. Bug 10 only if product numbers are chosen. Otherwise leave it documented.
10. Null-check pass in the section above. Do it after the behavior fixes, or only inside a function you are already changing. Start with `decodeCodedFailure`, the socket attachment helper, and the `participant` / `roomStatus` schemas, because those remove the casts and the `?? 12` fallbacks. Run the same typecheck, lint, format, and test commands. A schema change that rejects a payload the server currently sends is a behavior bug; cover it with a contract test first.

## Verification the next agent owes

For each fix: the new test failed before the change, the locked wrong assertion was updated where this doc says so, and `npm run typecheck`, `npm run lint`, `npm run format:check`, and `npm test` passed. Do not commit. Do not edit `docs/implementation-plan.md` except to leave its existing uncommitted edits untouched.
