# Testing strategy

Status: Confirmed — Decisions 144–148
Scope: Watch Party v1

## 1. Testing layers (144)

| Layer       | Tool                                               | Scope                                                                        |
| ----------- | -------------------------------------------------- | ---------------------------------------------------------------------------- |
| Unit        | Vitest                                             | Business logic, validation, state transitions and utilities                  |
| Integration | Vitest with Cloudflare Workers testing integration | HTTP, Durable Objects, SQLite, WebSockets and local R2                       |
| End-to-end  | Playwright                                         | Browser workflows, multi-participant interactions, video and voice workflows |

Unit tests are colocated with source files. Integration tests live in `tests/integration/`; E2E tests live in `tests/e2e/`. Use isolated browser contexts for separate participants. Automated tests must not depend on production infrastructure. Real SFU interoperability, browser compatibility and large-file processing require separate manual acceptance testing.

## 2. Behavioural coverage (145)

Every business rule must have corresponding tests, including successful operations, failures and relevant edge cases. Mandatory coverage includes:

- Room creation and admission, expiration and termination.
- Participant disconnection, reconnection and host reassignment.
- Authentication and authorization enforcement.
- Chat persistence and duplicate submission prevention.
- Video upload lifecycle and playback state transitions, including server-initiated initial playback.
- Voice signaling and subscription lifecycle.
- Resource cleanup and retry mechanisms.
- Invalid requests and critical failure scenarios.

Test observable behaviour rather than internal implementation details. No numerical coverage threshold or UI snapshot testing is required.

## 3. External dependencies and fixtures (146)

- Mock SFU, TURN and Turnstile API responses in automated tests.
- Use actual local Cloudflare R2, Durable Object and SQLite bindings for integration tests.
- Maintain small deterministic video fixtures covering supported codecs, multiple tracks, subtitles and unsupported formats. The final supported codec matrix remains subject to compatibility testing.
- Use simulated microphone input for automated voice tests. Actual media interoperability with Cloudflare is verified manually; mocked signaling alone does not establish it.
- Use controllable clocks for room expiration, reconnect deadlines and cleanup retry tests.
- Reset database and storage state between tests. Tests must be independent of execution order.
- Keep large-file processing and actual Cloudflare SFU interoperability outside the standard automated suite.

## 4. Continuous integration (147)

Use GitHub Actions. Run the following checks on pull requests targeting `main`:

| Check             | Tool              |
| ----------------- | ----------------- |
| Formatting        | Prettier          |
| Linting           | ESLint            |
| Type checking     | TypeScript        |
| Unit tests        | Vitest            |
| Integration tests | Vitest            |
| E2E tests         | Playwright        |
| Production build  | Vite and Wrangler |

Run formatting checks through a pre-commit hook on all branches. Failed CI checks block merging. Deploy production only after successful CI on `main`. Require manual acceptance testing at milestone completion, not every pull request. Automated load and performance testing are out of scope for v1.

## 5. Manual acceptance testing (148)

Before v1 release, verify:

- Chrome, Firefox, Edge and Safari on supported devices, subject to HLS.js and codec compatibility; native HLS fallback is not supported.
- Desktop and mobile layouts in portrait and landscape.
- Video processing with large files approaching the configurable default 2 GB limit, multiple codecs and embedded subtitles. Memory-constrained devices may fail to process large files.
- Progressive playback during uploading, buffering, seeking and synchronization.
- Actual Cloudflare SFU and TURN interoperability.
- Network interruptions, upload recovery, WebSocket reconnection and host reassignment.
- Room termination removes associated R2 objects and releases SFU resources, subject to the confirmed cleanup retry and outstanding upload URL handling rules.
- Production deployment supports the complete room creation, joining and watch party workflow.

Acceptance criteria are derived from the confirmed feature and security specifications, not new product requirements.

## 6. Deferred implementation details

Exact test cases, fixtures, test commands, mock interfaces and GitHub Actions configuration will be defined during implementation planning. Provider-specific voice contracts and the browser compatibility matrix must be verified before their final acceptance tests are established.

## OQ-21 diagnostics

Use local D1 migrations including a seeded pre-upgrade report. Verify UTC precision, retention boundaries, duplicate UUIDs, filtered outcomes and private input rejection. Verify aggregate counts with real local room sockets and concurrent admissions. Exercise the public totals, failure isolation and bug submission before and after joining in Chromium. Never send test reports to production.
