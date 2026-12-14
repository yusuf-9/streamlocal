# Agent guide — Watch Party / streamlocal

Status: approved by the owner on 2026-12-14.

This file defines how implementation agents work in this repository. It does not add product requirements. Product and technical behaviour come from the documents listed below.

## Required reading order

1. [`docs/product/CONCEPT.md`](docs/product/CONCEPT.md)
2. [`docs/product/PRD.md`](docs/product/PRD.md)
3. [`docs/product/DOMAIN.md`](docs/product/DOMAIN.md)
4. [`docs/product/UX.md`](docs/product/UX.md)
5. [`docs/engineering/ARCHITECTURE.md`](docs/engineering/ARCHITECTURE.md)
6. [`docs/engineering/DATA.md`](docs/engineering/DATA.md)
7. [`docs/engineering/CONTRACTS.md`](docs/engineering/CONTRACTS.md)
8. [`docs/engineering/SECURITY.md`](docs/engineering/SECURITY.md)
9. [`docs/engineering/INFRASTRUCTURE.md`](docs/engineering/INFRASTRUCTURE.md)
10. [`docs/engineering/TESTING.md`](docs/engineering/TESTING.md)
11. [`docs/engineering/CODING_GUIDELINES.md`](docs/engineering/CODING_GUIDELINES.md)
12. [`docs/planning/DECISIONS.md`](docs/planning/DECISIONS.md)
13. [`docs/planning/OPEN_QUESTIONS.md`](docs/planning/OPEN_QUESTIONS.md)
14. [`docs/planning/TASKS.md`](docs/planning/TASKS.md)
15. [`docs/planning/CONFORMANCE.md`](docs/planning/CONFORMANCE.md)

Feature work also requires the relevant file in [`docs/specs/`](docs/specs/) and any ADR in [`docs/adr/`](docs/adr/).

## Decision precedence

Use this order when documents disagree:

1. `docs/planning/DECISIONS.md` amendments.
2. `docs/engineering/SECURITY.md` and `docs/engineering/INFRASTRUCTURE.md`.
3. Feature specifications in `docs/specs/`.
4. Product, domain and UX documents.
5. General engineering documents.
6. Reference playbooks and archived material.

`docs/engineering/CLIENT_CODEBASE_ARCHITECTURE.md` and `docs/engineering/SERVER_CODEBASE_ARCHITECTURE.md` are non-binding reference playbooks. Do not import their monorepo, ORM, broker, CI, health-endpoint, response-envelope or process-management choices unless an approved ADR introduces them.

No change to confirmed behaviour may be made by an agent. Record a proposed amendment in `docs/planning/OPEN_QUESTIONS.md` and wait for owner approval.

## Code quality

- Preserve the existing folder structure, feature organization and module boundaries during rewrites and refactors. Follow the conventions of neighbouring files.
- Apply [Coding Guidelines §5](docs/engineering/CODING_GUIDELINES.md#5-naming-and-function-design) to new and rewritten code. Use clear names, focused functions, straightforward control flow and multi-line TSDoc for public APIs and non-obvious logic.

## Workflow

- Work on one milestone slice at a time, in a dedicated branch or worktree.
- Start from the conformance row and its acceptance evidence.
- Write the failing test first (red), then implement (green), then refactor.
- Change shared contracts before server or client code.
- Implement the server behavior, then wire the client.
- Delete the replaced legacy endpoint, message, schema, store field and tests in the same slice. Do not leave parallel old/new paths.
- Keep changes scoped. Do not refactor unrelated code or upgrade unrelated dependencies.
- Update `docs/planning/CONFORMANCE.md` only with actual verified evidence, never with assumptions.

## Definition of done

A slice is complete only when all of these are true:

- Review the diff for readability, consistency with the surrounding code and accurate multi-line documentation.
- Review every changed catch block and promise rejection handler against [Coding Guidelines §9](docs/engineering/CODING_GUIDELINES.md#9-error-handling). Verify expected failures, unexpected thrown values and cleanup failures are handled and tested.
- Every affected `CONFORMANCE.md` row is `Conforms` or has an owner-approved limitation.
- Unit, integration and (where applicable) end-to-end tests cover success, failure and edge cases.
- `npm run typecheck`, `npm run lint`, `npm run test`, `npm run build` and `npm run format:check` pass.
- Manual acceptance steps for the slice are recorded with date and environment.
- No legacy path for the replaced behavior remains reachable.
- No JWT, signed URL, secret, raw authentication header or provider credential is logged or persisted.
- The relevant source document remains accurate; stale wording is resolved through `DECISIONS.md`, not silently ignored.

## Testing rules

- Unit tests are colocated with source files.
- Integration tests live in `tests/integration/` and use real local Durable Object SQLite, WebSocket and R2 bindings.
- End-to-end tests live in `tests/e2e/` and use isolated browser contexts per participant.
- Mock Turnstile, SFU, TURN and other provider boundaries; never call production infrastructure from automated tests.
- Inject clocks and deterministic inputs for time, expiry, grace and retry behavior.
- Never weaken an assertion or change a test merely to make an incorrect implementation pass.
- A passing legacy test suite is not evidence of conformance. Tests are rewritten with the behaviour.

## Security rules

- Identity is derived from a verified JWT or authenticated socket, never from caller-supplied IDs.
- JWT lives in client memory only. Only the theme preference may use localStorage.
- Browser WebSocket authentication uses the `room-v1` plus JWT subprotocol offer. Do not put tokens in query parameters.
- HLS and subtitle media requests use an Authorization Bearer header. Do not add JWT query parameters or cookies.
- Derive authorization from current Room DO membership, lifecycle and role. Client checks are UX only.
- Validate all HTTP, WebSocket and provider payloads with shared Zod schemas at the boundary.
- Never log credentials, tokens, signed URLs or raw authentication headers.

## Reporting template

Every implementation report must include:

1. **Milestone/task IDs** completed.
2. **Behaviour changed** and which specification clauses it implements.
3. **Files added, changed or deleted**, including legacy paths removed.
4. **Tests and evidence**: commands run, results, integration/E2E coverage, manual checks.
5. **Conformance matrix rows** moved and why.
6. **Open questions or limitations**, with owner decisions needed.
7. **Follow-up work** that is explicitly out of scope for this slice.

## Change control

- Proposed product or contract changes: add to `OPEN_QUESTIONS.md`.
- Accepted historical amendments: add to `DECISIONS.md`.
- Significant architecture or dependency decisions: add an ADR in `docs/adr/` and obtain approval before implementation.
- Routine implementation choices do not require an ADR.
