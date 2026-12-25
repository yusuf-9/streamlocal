# Client error reporting

Approved 2026-12-20 under OQ-19.

## Context

A participant may see a playback or voice failure that never reaches the Worker. A support reference should identify the same occurrence in the UI and in centralized diagnostics. Decision 142 previously deferred all structured logging to v2.

## Decision

Compose a shared reporter at the browser entry. Generate a random UUID for each new failure and carry it through existing error handling. Keep the stable application error code separate. Show the reference alongside the existing safe message in its current location. Reuse the ID when the same failure propagates between layers.

Cover HTTP failures, socket errors, upload, HLS, subtitles, voice setup and recovery, React boundaries, uncaught errors and unhandled rejections. Distinguish unsupported playback, playlist and segment failures, decoding and blocked playback. Skip intentional cancellation. Suppress repeated reports during automatic retries.

Use a dedicated HTTP adapter method to submit a small JSON body to a same-origin Worker route. Reporting is best effort, with a bounded timeout, no persistent queue and no recursive reporting. Display the ID even when offline. Delivery is not guaranteed.

Allow pre-admission reports without credentials. Treat all fields as untrusted. Check origin, content type and body size before parsing. Use a strict shared Zod schema for the UUID, operation, optional HTTP status, browser and platform family and a rawError JSON object containing only validated source fields. Add receipt time and release on the Worker. Reject extra fields. Never serialize arbitrary exceptions, stack traces, URLs, headers, payloads, room or participant identifiers, file names, SDP or credentials.

## Storage and consequences

Use one D1 database per environment with a unique reference, indexed receipt time and hourly deletion of records aged 30 days or older. Workers Logs alone would give a shorter lookup window. D1 requires provisioning, migrations and cleanup. Keep diagnostics separate from room state. Browser origin checks do not authenticate a sender. Fabricated reports can consume quota. Application rate limiting requires separate approval under decision 141.

## Acceptance

Test unique IDs, propagation without duplicates, malformed and sensitive input rejection, offline and reporting failures, and lookup by ID. Exercise pre-admission, HLS and voice failures in isolated browser tests. Verify iOS playback failure reporting on a real device.

## Amendment approved under OQ-21 — 2026-12-23

Reuse each environment's D1 binding for actionable errors, voluntary reports and anonymous counters. This supersedes the original room identifier exclusion, dedicated error-only storage and reporting of expected outcomes. Apply the shared policy before generating a reference and again on the Worker. Feature services suppress cancellations, expected user or permission rejections and transient retries. Preserve unexpected failures and exhausted recovery.

The server increments counters on successful admission and committed initial playback. The Room DO schedules the latter directly without changing its schema, protocol or authoritative state. D1 writes can be lost during outages. Never retry an ambiguous increment. No durable event log or visitor identifier is needed.

Only a voluntary report accepts a short description. Reject recognizable secrets, warn about private content, and never log report bodies. Origin checks cannot prevent fabricated submissions. Explicit submissions require confirmation and reuse the same UUID when retrying an unchanged draft. See [security requirements](../engineering/SECURITY.md#142--logging).
