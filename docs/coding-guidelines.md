# Coding Guidelines

These rules guide implementation of Streamlocal. Product behavior is defined in `docs/implementation-spec.md`. Use the two Cloudflare prototype apps as references only; do not build the product inside either prototype or `test-apps/streamlocal-app`.

## Architecture

- Dependencies point inward: presentation → core/contracts; infrastructure implements core ports. Shared contracts live in `shared/` and import no app or server code.
- Keep client and server code separate. Both may use `shared/`.
- Organize client code by `app/` (composition, routes, providers), `core/` (domain, ports, services, stores), `infrastructure/` (external adapters), and `features/` (presentation). Server code uses transport → services → repositories.
- Presentation does not access browser or network APIs directly. Core has no React, browser globals, or I/O.
- Features do not import other features or infrastructure. Compose dependencies in app/server composition roots.
- Enforce import boundaries and restricted globals with lint rules where practical.

## Dependency injection and boundaries

- Export classes and functions, never preconstructed service instances. Do no work at module import time.
- Use constructor injection with a typed dependency object. Depend on interfaces/ports; composition roots choose concrete adapters.
- Inject outside-world dependencies such as `fetch`, sockets, storage, clock, randomness, and environment values. Keep their use in adapters or composition roots.
- Create stores through factories in the composition root. Keep test fakes under `tests/fakes` or in dev-only adapters; never import them into production entry points.
- Validate every external boundary: HTTP, WebSocket, environment/config, and persisted data when read. Define shared wire schemas once.
- Only `server/config.ts` reads server environment variables. Validate required settings at startup; keep secrets out of client bundles, source, and logs.

## Client and server patterns

- For non-trivial screens, use a container to coordinate loading/error/empty/ready states, hooks for loading and interactions, and a presentation view driven by props. Keep simple components simple.
- Use Axios through a typed HTTP adapter for HTTP requests. Keep request/response data in feature hooks or the room state store when it must be shared or updated by sockets; use component state for short-lived UI state. Do not mirror the same source of truth across them.
- Keep HTTP caching and refresh behavior explicit in the feature/service that owns the request. Skip requests when nothing changed; do not add a server-state library without an ADR explaining the need.
- Services return `Result` tuples for expected failures. Adapters validate and format network payloads; UI handles stable error/state codes through a message catalog, not raw server strings.
- Use shared Zod schemas and React Hook Form with the Zod resolver for forms. Give forms deliberate defaults and handle pending and failure states.
- Route definitions, path builders, and gates live in `app/`; do not scatter path strings through features.
- Server handlers parse, validate, authorize, call a service, and map its result to a response. Services own business operations; repositories own persistence queries and mapping.
- Centralize unexpected error handling. Keep API documentation aligned with externally visible behavior.

## TypeScript and code quality

- Use TypeScript `strict`. Avoid `any`; use `unknown` and narrow. Do not use `@ts-ignore` without a linked issue.
- Model protocol states/events as discriminated unions and use exhaustive switches with a `never` check.
- Prefer small pure functions; inject time and randomness. Name units explicitly (`timeoutMs`, `sizeBytes`); timestamps are epoch milliseconds.
- Keep files focused; split files that grow beyond roughly 300 lines. Comments explain why, not what.
- Use semantic design tokens and accessible shared UI primitives. Preserve keyboard access.
- Do not add a service, framework, major dependency, or architecture-level exception without a short ADR in `docs/adr/`. Pin and justify dependency versions.

## Test-driven development

- Implement every behavior using the red/green/refactor cycle: write a focused failing test first, make the smallest change that passes it, then refactor while keeping tests green.
- Do not write implementation code for a behavior until its failing test demonstrates the gap. For a bug fix, reproduce it with a failing regression test first.
- Start with pure domain/unit tests; add adapter, integration, component, and end-to-end tests at the layer where behavior crosses boundaries.
- Build tests from a composition container with injected fakes. Do not mock modules to replace hidden globals; fix the dependency boundary instead.
- Test hooks and components through their providers and a test container. Use an injected clock for time-dependent logic; pure code must not call `Date.now()` or `Math.random()`.
- Keep tests deterministic and assert observable behavior, including relevant error, loading, pending, and empty states.

## Tooling and completion

- Use Prettier for formatting, ESLint for linting (including boundary/DI rules), and Husky to manage commit hooks. Configure `lint-staged` to format and lint staged code files.
- Provide these package scripts:

  ```json
  {
    "scripts": {
      "lint": "eslint . --max-warnings=0",
      "typecheck": "tsc -b",
      "format": "prettier --write .",
      "format:check": "prettier --check .",
      "prepare": "husky"
    }
  }
  ```

- `npm run typecheck` builds the TypeScript projects and exits non-zero on errors. Configure project references or per-root TypeScript configs so it covers shared, client, and server code.
- On every commit, the Husky pre-commit hook runs `lint-staged`, `npm run lint`, and `npm run typecheck`. The commit proceeds only when all succeed. `lint-staged` runs Prettier and ESLint on staged code files; formatting-only files are formatted with Prettier.
- CI runs the full lint, typecheck, and test suites. Do not bypass hooks with `--no-verify` or disable lint rules without a linked issue.
- Make small vertical-slice changes with conventional commit prefixes (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`).
- Before considering a change done, check that tests were written first and pass, layering/DI and input validation rules hold, configuration is centralized, UI states and message catalog use are covered, and relevant API docs/ADRs are updated.

## Avoid

- Module-level service instances or construction outside composition roots.
- Browser/network APIs in presentation or core; persistence queries in handlers.
- Duplicated sources of truth, free-form error strings, unvalidated external input, empty `catch` blocks, or hard-coded environment configuration.
