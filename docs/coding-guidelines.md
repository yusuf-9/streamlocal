# Architecture and Coding Guidelines

General principles for this repository. Written to be copied into the repo root as `AGENTS.md`. Product behavior lives in the spec; this document covers only how the code is organized and written.

## 1. Principles

1. **Dependencies point inward.** Presentation depends on core abstractions; infrastructure implements them; core depends on nothing but shared contracts.
2. **Dependency injection, composed in one place.** Modules export classes, never live instances. Only composition roots construct things.
3. **One contract, defined once.** Types, schemas, error codes, and config schemas shared by client and server live in `shared/`.
4. **Validate at every boundary.** Never trust input that crossed one.
5. **Pure logic where possible.** Business rules are functions that take their inputs (including the time) as arguments.
6. **Centralized configuration.** One layer reads the environment and validates it at startup.
7. **Boring technology.** No new service, framework, or major dependency without a short written decision record.

## 2. Repository layout

```text
shared/            # contracts: schemas, types, error codes, Result, config schema (no I/O)
src/               # client
  app/             # composition root, providers, routes, route gates
  core/            # domain types, ports (interfaces), services, stores, query keys, message catalog
  infrastructure/  # adapters: http, sockets, browser storage, clock, config
  features/        # presentation, grouped by feature, then by kind of work
    <feature>/{containers,hooks,components,queries}
  components/      # shared accessible UI primitives
  lib/             # pure helpers
server/
  index.ts         # entry: builds the container, routes the request
  composition.ts   # the only place server objects are constructed
  config.ts        # the only reader of environment variables
  transport/       # routes, middleware, socket handling
  services/        # business operations (classes)
  repositories/    # all persistence queries and data mapping (classes)
  infrastructure/  # adapters for external systems, clock, id generation
tests/             # unit, integration, e2e, fakes
docs/              # specs, API reference, decision records (docs/adr)
```

Use the `@/` alias for client imports and `import type` for type-only imports.

## 3. Layers and dependency rules

| Layer | Owns | May depend on |
|---|---|---|
| Presentation (`features`, `components`) | Rendering, interaction, UI state | core types and services via hooks, `shared/` |
| Application (`app`) | Composition, providers, routes | everything |
| Core (`core`) | Domain types, ports, services, stores | `shared/` only; no React, no browser globals |
| Infrastructure (`infrastructure`) | Adapters for HTTP, storage, sockets, clock | core ports, `shared/` |

Server: **transport** (parse, validate, authorize, respond) → **services** (business operations) → **repositories** (persistence). Services depend on repository and infrastructure *interfaces*.

Rules:

- `shared/` imports nothing but standard libraries and the validation library.
- Client never imports server code and vice versa; both may import `shared/`.
- Features do not import other features or infrastructure. Features meet only in `app/`.
- Presentation never touches `window`, `fetch`, `localStorage`, or other browser APIs; it uses services and providers.
- Enforce these with ESLint import-boundary rules so violations fail the build.

## 4. Dependency injection

- **Export classes, not instances.** No `export const service = new Service()`. No work at import time.
- **Constructor injection.** A class takes its dependencies as one typed parameter object. No reaching for globals inside methods.
- **Composition roots** (`src/app/composition.ts`, `server/composition.ts`) are the only places that call `new` on services, repositories, clients, stores, and adapters.
- **Inject the outside world:** `fetch`, sockets, `window`, storage, `Date.now`, randomness, id generation, environment values. Use them only inside infrastructure adapters or receive them as dependencies.
- **Depend on interfaces (ports).** The composition root picks the concrete adapter. Tests and dev mode swap adapters through the container, not through module mocking.
- **Stores are factories** (for example Zustand's `createStore`), created in the composition root and consumed through provider hooks. No module-level `create()`.
- **Fakes** live in `tests/fakes` or dev-only adapters and are never importable from production entry points.

```ts
// Do this
export class ItemService {
  constructor(private readonly deps: { repo: ItemRepository; clock: Clock }) {}
}

// Composition root
const itemService = new ItemService({ repo: new SqlItemRepository(db), clock: new SystemClock() });

// Never this
export const itemService = new ItemService(/* ... */);
```

## 5. Client patterns

**Component pattern.** For non-trivial screens:

- **Container:** coordinates hooks and picks loading, error, empty, or ready states.
- **Loader hook (`useXLoader`):** fetches and shapes data; returns a plain object, no JSX.
- **Handler hook (`useXHandlers`):** owns interaction, forms, mutations, navigation, and side effects; returns values and callbacks, no JSX.
- **Presentation component (`XView`):** renders from props; no business decisions.

Derive prop types from hooks with `ReturnType<typeof useXHandlers>`. Hooks stay unconditional; if behavior depends on loaded data, render a small bridge child after the container's loading and error checks. Keep simple components simple.

**State.**

| Kind | Where |
|---|---|
| Remote request/response data | React Query |
| Shared client state (including data pushed by a socket) | Zustand store factories |
| Short-lived UI state | Component state |

Never mirror one source of truth into another system. Select only the values a component needs from a store; keep store actions small and explicit. Use an injected event manager only for cross-cutting events with no natural component relationship; prefer props, context, or store actions otherwise.

**Data fetching.**

- Services return `Result` tuples. Query and mutation functions unwrap them by throwing the error, so React Query exposes its normal error state.
- Query keys come from one factory (`core/query-keys.ts`) and include every parameter that affects the result.
- After a mutation succeeds, invalidate the narrowest relevant keys. Skip the request when nothing changed.
- Validate and type payloads at the HTTP adapter with shared schemas. Format errors there so presentation never handles raw network errors.

**Forms.** React Hook Form with the Zod resolver, using schemas from `shared/`. Define deliberate defaults. Handler hooks own submit, reset, and mutation behavior. Guard actions while pending and handle failures.

**Routing.** Route definitions, path builders, and route gates live in `src/app`. No path strings elsewhere. Navigation decisions live in handler hooks.

**Styling and UI.** Build from shared accessible primitives and semantic design tokens, not hard-coded palette values. Preserve keyboard access.

**User-facing text** comes from a message catalog keyed by error or state code, never from raw server messages.

## 6. Server patterns

- **Handlers coordinate only:** validate input, authorize, call a service, map the result to a status and body. No persistence or core operations inside handlers.
- **Persistence behind repositories.** Callers depend on repository operations and never build queries.
- **Validate external input** (params, queries, bodies, socket messages) with Zod and return structured client errors.
- **Centralized error handling.** Unexpected errors propagate to one error handler.
- **Messages are contracts.** Share schemas and event definitions with the client; keep API docs aligned with externally visible behavior.
- **Centralized config.** Only `server/config.ts` reads environment variables; required settings are validated at startup and secrets never appear in source.

## 7. TypeScript and error conventions

- `strict` mode. No `any` (use `unknown` and narrow). No `@ts-ignore` without a linked issue.
- Model messages, events, and states as discriminated unions; use exhaustive `switch` with a `never` check.
- Prefer small pure functions; keep side effects at the edges.
- Names include units where relevant (`timeoutMs`, `sizeBytes`). Timestamps are epoch milliseconds.
- Keep files focused; split when a file passes roughly 300 lines.
- Comments explain *why*, not *what*.
- **Result tuples** for expected failures; throw only for unexpected errors:

```ts
// shared/result.ts
export type Result<T, E extends AppError = AppError> =
  | readonly [data: T, error: null]
  | readonly [data: null, error: E];
export const ok = <T>(data: T) => [data, null] as const;
export const fail = <E extends AppError>(error: E) => [null, error] as const;
```

- Errors carry stable codes from `shared/errors.ts`. No empty `catch`.

## 8. Testing

- Build tests from a container with fakes; do not mock modules to replace hidden globals (if you need to, the code broke the DI rule).
- Unit-test pure logic with an injected clock. Never call `Date.now()` or `Math.random()` in pure code.
- Test hooks and components through the provider with a test container.
- A bug fix starts with a failing test.

## 9. Tooling and commit workflow

Tools: **Prettier** (formatting), **ESLint** (linting, including import boundaries and DI rules), **Husky** (git hooks), **lint-staged** (runs checks on staged files).

### Scripts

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

- `npm run typecheck` runs the TypeScript build and exits non-zero on any error.
- `npm run lint` runs ESLint across the repository and fails on any warning.
- `npm run format` / `format:check` apply or verify Prettier.

### Commit hook

On every commit, Husky runs the pre-commit hook. The commit is blocked unless both checks pass.

```sh
# .husky/pre-commit
npx lint-staged
npm run typecheck
```

```json
{
  "lint-staged": {
    "*.{ts,tsx,js,jsx}": ["prettier --write", "eslint --max-warnings=0"],
    "*.{json,md,css,yml,yaml}": ["prettier --write"]
  }
}
```

- lint-staged formats and lints only the staged files for speed, using the same ESLint config as `npm run lint`. Type checking cannot run per file, so `npm run typecheck` runs on the whole project.
- Do not bypass the hook with `--no-verify`. CI runs the full `npm run lint`, `npm run typecheck`, and the tests, so anything the hook missed is still caught.

### Configuration

- **Prettier:** one `.prettierrc` (for example `singleQuote`, `printWidth: 100`, trailing commas) plus a `.prettierignore`. Adjust defaults once and leave them. Formatting is never debated in review.
- **ESLint:** flat config (`eslint.config.js`) with `typescript-eslint` (type-aware rules), the React Hooks plugin, and `eslint-config-prettier` last so formatting rules never conflict with Prettier. Include:
  - import-boundary rules matching section 3 (`no-restricted-imports` per folder);
  - a rule against module-level construction of services (`no-restricted-syntax` flagging `export const x = new ...`);
  - restricted globals (`window`, `localStorage`, `fetch`, `Date.now`, `Math.random`) outside `infrastructure/` and composition files;
  - `no-explicit-any` and exhaustive-switch checks.
- **TypeScript:** `strict`, with project references or one config per source root so `tsc -b` covers `shared/`, `src/`, and `server/`.

## 10. Workflow and definition of done

- Small PRs, one vertical slice each; conventional commit messages (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`).
- Add a short decision record in `docs/adr/` when changing an architecture-level choice or adding a dependency.
- Pin dependency versions and justify each new one.

A change is done when:

- [ ] Layering and DI rules are respected; no module-level instances
- [ ] Inputs are validated with shared schemas; no new `any`
- [ ] Config values come from the config layer, not literals
- [ ] Loading, error, pending, empty, and success states are handled
- [ ] User-facing text comes from the message catalog
- [ ] Tests added at the right layer
- [ ] `npm run lint` and `npm run typecheck` pass (the commit hook enforces this)
- [ ] API docs and decision records are updated where relevant

## 11. Things not to do

- Do not export instances or construct services outside a composition root.
- Do not call browser or network APIs from presentation or core code.
- Do not duplicate a source of truth across React Query, Zustand, and component state.
- Do not return free-form error strings; use stable codes.
- Do not bypass the commit hook or disable lint rules without a linked issue.
