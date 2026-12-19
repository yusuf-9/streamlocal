# Coding Guidelines

Status: Revision for review — retains approved coding decisions 1–15 and incorporates selected client/server architecture playbook guidance.
Repository destination: `docs/engineering/CODING_GUIDELINES.md`.

These guidelines govern implementation of the watch party application. Product behavior remains defined by the product, engineering and feature specifications. Follow `AGENTS.md` and the decision precedence rules in `docs/planning/DECISIONS.md`. Do not reinterpret these guidelines as permission to change product requirements or the existing directory structure.

## 1. Dependency injection and composition

- Export classes, factories and functions, not preconstructed service instances or singleton services. Avoid side effects at module import time.
- Use constructor injection with typed dependency objects for stateful services and explicit parameters for stateless operations.
- Depend on interfaces or ports at infrastructure boundaries; composition roots select concrete adapters and instantiate services and stores.
- Inject external dependencies including network clients, sockets, storage, clocks, randomness and configuration. Keep external API access in adapters or composition roots.
- Do not introduce a DI framework or unnecessary interfaces and classes for pure utilities.
- Respect Cloudflare-managed lifecycles, including Durable Object construction and hibernation.

- Keep constructors cheap and side-effect-free: perform I/O, connect, subscribe and start work through explicit lifecycle methods, not during construction or rendering.
- Keep injected dependencies private and readonly where practical. Pass specific collaborators, not an entire dependency registry or service locator.
- Compose dependencies in lifecycle order; provide stable instances for the lifetime of their scope. On the client, use scoped React providers and guarded consumer hooks for dependency access. Tests can supply alternative compositions with fakes.
- Keep construction separate from activation and disposal; React remounts and Durable Object reinitialization must not duplicate external work. Pure utilities, constants and types may be imported directly.

## 2. Approved frontend stack

| Purpose                    | Library                                            |
| -------------------------- | -------------------------------------------------- |
| UI                         | React                                              |
| Build                      | Vite                                               |
| Routing                    | React Router (declarative mode)                    |
| Shared state               | Zustand                                            |
| Validation                 | Zod                                                |
| Styling                    | Tailwind CSS                                       |
| UI primitives              | shadcn/ui                                          |
| Icons                      | Lucide React                                       |
| Toasts                     | Sonner                                             |
| HTTP                       | Native Fetch API through an injected typed adapter |
| Class composition          | clsx and tailwind-merge                            |
| Playback                   | HLS.js                                             |
| Segmentation               | FFmpeg WASM                                        |
| Component tests            | React Testing Library                              |
| Unit and integration tests | Vitest                                             |
| End-to-end tests           | Playwright                                         |

- Install dependencies when needed rather than upfront.
- Use native HTML forms and React state with direct Zod validation. Handle validation, submission, pending and failure states explicitly. Do not introduce React Hook Form or its resolvers.
- Do not add Axios, Redux, TanStack Query or other major dependencies without an approved ADR and a concrete need.
- Shared Zod schemas are the source of truth for runtime validation and inferred communication types.

## 3. Engineering principles

- KISS: choose the simplest solution satisfying the requirements.
- YAGNI: do not implement hypothetical future functionality or extensibility.
- DRY: avoid duplicating business knowledge; do not abstract solely because code looks similar.
- Apply SOLID pragmatically. Prefer composition over inheritance.
- Prefer explicit dependencies, behavior and side effects over implicit magic.
- Separate presentation, business logic, persistence and infrastructure responsibilities.
- Fail fast on invalid configuration and violated invariants.
- Maintain one source of truth for state, configuration and validation.
- Follow established project patterns. Favor readability and maintainability over cleverness, premature optimization and excessive abstraction.

- Organize code by business capability and responsibility, not only by technical file category. Keep feature-specific logic close to its consumers; common code must be feature-agnostic.
- Prefer local reasoning: a change to one feature should not require navigating unrelated feature internals.
- Prefer typed descriptor maps or registries for genuinely repeated variant-selection logic; use straightforward conditionals when simpler. Do not build speculative generic registries.

## 4. TypeScript conventions

- Enable strict mode for shared, client and server code.
- Avoid `any`; use `unknown` and narrow appropriately. Avoid unsafe assertions and non-null assertions.
- Prohibit `@ts-ignore` and undocumented `@ts-expect-error` directives.
- Infer types from Zod where runtime validation is needed; prefer inference for local variables.
- Explicitly declare parameter and return types of exported functions.
- Model protocol messages, lifecycle states and results as discriminated unions; use exhaustive switches with `never` checks.
- Prefer string literal unions to TypeScript enums, immutable data and `readonly` where appropriate.
- Prefer named exports except where frameworks or tooling require default exports.
- Avoid complex type-level programming and advanced generics without a concrete need.
- Encode units in names, e.g. `timeoutMs`, `durationSeconds`, `sizeBytes`. Timestamps follow the existing epoch-millisecond convention.

- Use `as const` for fixed literal maps and derive types from their definitions when no runtime schema is required. Type discriminator-keyed maps so missing cases are caught at compile time.
- Model mutually exclusive loading and lifecycle states explicitly rather than combining contradictory boolean flags. Keep independent concerns separate.
- Distinguish domain values, view props, persistence records and transport DTOs when their shapes differ; map at boundaries rather than leaking provider-specific data.
- Use `import type` for type-only imports.

## 5. Naming and function design

| Entity                               | Convention                                     |
| ------------------------------------ | ---------------------------------------------- |
| React components and component files | PascalCase, e.g. `VideoPlayer.tsx`             |
| Other source files                   | kebab-case, e.g. `room-service.ts`             |
| Functions and variables              | camelCase                                      |
| Classes, interfaces and types        | PascalCase                                     |
| Constants                            | UPPER_SNAKE_CASE                               |
| Hooks                                | `use` prefix                                   |
| Booleans                             | Semantic names, e.g. `isConnected`, `hasVideo` |
| Test files                           | `.test.ts` or `.test.tsx`                      |

- Give each function one clear responsibility; prefer pure functions and early returns.
- Use typed parameter objects for several related parameters. Avoid boolean parameters that substantially change behavior.
- Separate transformations from state mutations where practical.
- Name files by responsibility rather than generic `utils.ts`, `helpers.ts` or `common.ts`.
- Review files approaching 300 lines for possible responsibility separation; this is not a hard limit.
- Comments explain intent, rationale and non-obvious constraints, not what the code visibly does.

- Name service commands after intent (`admitParticipant`, `discardVideo`), rather than exposing generic setters for business operations. Use one cohesive service per use-case family, not one class per entity or a catch-all manager.
- Use `handle<Event>` for UI handlers and `on<Event>` for callback props. Name store factories `create<Feature>Store`.
- Keep import grouping consistent; use existing project aliases for cross-module imports and relative imports for nearby private implementation files.

### Readability and multi-line documentation

- Write code that reads naturally from top to bottom. Name operations in the language of the domain, handle exceptional cases early and keep the main path easy to follow.
- Prefer a direct expression over a clever shortcut. Extract a helper when its name clarifies a rule or lets the reader understand the calling code without following implementation details.
- Document public APIs and non-obvious internal logic with multi-line TSDoc blocks directly above the declaration. Start with its purpose, then explain any assumptions, invariants, side effects, failure modes or cleanup obligations a caller needs to know.
- Use parameter and return tags only when they add meaning beyond the TypeScript signature. Skip boilerplate for self-explanatory local code. Update documentation alongside behavior changes.

For example, explain the rule that makes a participant eligible for host succession.

```ts
/**
 * Selects the longest-standing connected participant as the next host.
 *
 * A disconnected participant keeps their reserved slot during grace but
 * cannot inherit the role. Equal admission times are resolved by participant
 * ID. Returns null when the room has no connected successor.
 */
export declare function selectNextHost(
  participants: readonly Participant[],
): Participant | null;
```

## 6. Module boundaries

- Shared contracts and domain types import neither client nor server implementations. Client and server never import each other.
- Presentation does not directly access network, storage or WebRTC APIs.
- Domain logic is independent of React and infrastructure APIs.
- Infrastructure adapters encapsulate external services, browser APIs and Cloudflare bindings.
- Features do not import other features' internals. Coordinate through shared services, stores or composition roots.
- Expose explicit module public interfaces and prohibit circular dependencies.
- Enforce import boundaries through ESLint wherever practical.
- Preserve the existing folder structure and code organization when rewriting features. Keep related components, hooks, services, stores and tests in their established locations. Follow neighbouring modules when adding files. Avoid moving code or adding layers solely to fit a pattern.

### Responsibility and dependency map

| Unit                         | Owns                                                  | Must not own                                              |
| ---------------------------- | ----------------------------------------------------- | --------------------------------------------------------- |
| App/feature composition      | Providers, layout, dependency wiring                  | Business calculations or transport operations             |
| Component                    | JSX, props, local interaction                         | Service construction, HTTP or persistence                 |
| Controller hook              | UI orchestration, selectors, handlers, effects        | Wire protocols or complex domain rules                    |
| Store                        | Observable state, synchronous actions                 | I/O, subscriptions to external systems or async workflows |
| Application service          | Use cases, coordination, side effects                 | JSX or component state                                    |
| Domain model / pure function | Rules, transformations, invariants                    | React, transport, store mutation or external I/O          |
| Infrastructure adapter       | Provider APIs, protocol details, resource handles     | Presentation or application policy                        |
| Shared/common module         | Reusable feature-independent primitives and contracts | Feature internals                                         |

The normal client dependency flow is component → hook → application service → domain rules and injected ports. Hooks also read stores. Concrete adapters implement ports and are wired by composition roots. Domain computations receive explicit inputs rather than accessing a hidden store. Server dependency flow is transport → application operation → repository/adapter ports. No lower layer imports its composition root.

- Use deliberate module entry points for public APIs where useful; keep private files private. Avoid broad re-export barrels and deep imports across module boundaries.
- Co-locate non-trivial components with private hooks, child components, types and constants as complexity warrants. Promote reusable children to the nearest shared scope; do not create empty scaffolding folders or mandate a new directory layout.

## 7. React conventions

- Use functional components and hooks.
- Keep presentation focused on rendering and interactions; extract non-trivial logic and side effects into hooks or framework-independent services.
- Use container/view separation for complex screens, not simple components.
- Use Zustand for shared state and React state for local state; derive values rather than duplicating them.
- Use effects for external synchronization, not derived state or user event handling. Clean up subscriptions, timers and resources.
- Avoid unnecessary useMemo/useCallback; memoize when justified.
- Prefer composition over highly configurable components.
- Centralize route definitions, path builders and guards.
- Avoid excessive prop drilling without unnecessarily globalizing state.
- Explicitly handle loading, pending, error, empty and ready states where applicable.

### Client composition and lifecycle

- App and feature shells compose providers and layout. Keep boot logic in services and controller hooks; a loading gate renders the initialization state rather than performing business operations.
- Initialize stores before services that depend on them, then initialize feature resources before consumers need them. Fail fast on missing providers; keep contexts small and scoped.
- Initialization and cleanup must tolerate remounts, cancellation and repeated invocation. Do not allow failed initialization to leave the UI stuck in a permanent loading state.
- Split controllers by concern. Return named data and handlers rather than large positional tuples. Use refs for imperative handles that are not render data, such as player handles.
- Declare real effect dependencies. Read current state through a stable store handle in async callbacks where needed; do not rely on stale captured state.
- Compose complex screens from meaningful sections; keep overlays unmounted when closed if they own expensive resources. Lazy-load only when useful.
- Use error boundaries around routes and independent failure-prone widgets where appropriate, with actionable fallbacks and reset options. Expected operational errors still use normal typed results and UI states.

### Client service and adapter conventions

- Services coordinate use cases: read current state, validate preconditions, apply domain rules, call injected adapters and update state according to the approved protocol. Keep pure domain computations independently testable.
- Define thin typed API operations around the injected Fetch adapter. Centralize endpoint paths, request formatting, authentication, response parsing and error normalization. Do not pass raw Response objects or provider-specific errors into UI/domain code.
- Make request refresh/caching policy explicit; do not introduce a second server-state cache. Only use optimistic state where the feature contract permits it (e.g. pending chat); reconcile with acknowledgements and snapshots.
- Keep HTTP/WebSocket adapters and media integrations independent of React. Browser resource access belongs at adapter boundaries; hooks wire resources to component lifecycles.

## 8. Backend conventions

- HTTP and WebSocket handlers parse, validate, authorize, invoke services and map responses.
- Services own business operations and lifecycle transitions; repositories own SQL, persistence and database-to-domain mapping.
- Adapters encapsulate R2, SFU, TURN and Turnstile interactions.
- Centralize configuration parsing and validation. Inject validated configuration into business logic; keep secrets out of client bundles.
- Keep database, domain and wire models conceptually distinct.
- Make transaction boundaries explicit at the business-operation level and centralize authorization.
- Durable Object classes manage lifecycle, orchestration and composition; extract complex logic into independently testable services.
- Avoid generic base services/repositories and unnecessary abstractions.
- Validate incoming HTTP and WebSocket data, external service responses, and configuration at their boundaries according to existing contracts.

### Persistence and external coordination

- Group repositories by aggregate or cohesive table cluster. Expose intention-revealing operations, return domain-shaped values rather than raw rows, return `null` for missing single records and arrays for lists. Use parameterized SQL and explicit public projections where needed.
- Validate persisted data at the repository mapping boundary where necessary. Keep migrations ordered and append-only once applied; use the approved versioned transactional Durable Object initialization strategy, not a separate migration server or ORM.
- Keep low-level provider protocol adapters distinct from multi-step application coordination when warranted. Coordinators own sequencing, domain state transitions and recovery; adapters own protocol details and map validated provider responses to internal types.
- Persist resource identifiers, ownership and lifecycle/cleanup state required for restart recovery according to DATA.md. Use correlation IDs and durable pending-operation records only when a workflow actually needs restart-safe asynchronous correlation; additional persistent models require approval.
- Do not perform external API calls within SQLite transactions. Commit authoritative mutations before acknowledgements or broadcasts. Revalidate state when an awaited external operation can race with departure, reassignment or termination.

### Transport and realtime lifecycle

- Authenticate at the edge, derive the principal from verified credentials, and separately authorize the operation against current room membership and role. Never trust caller-provided identity or ownership claims.
- Route validated messages through explicit typed dispatch. Centralize connection handling, recipient selection, sender exclusion and error mapping in the realtime layer; services should not iterate sockets or construct HTTP responses.
- Use the Durable Object Hibernation API and connection attachments for recoverable connection identity. Do not rely on an in-memory registry surviving eviction. Missing or closed connections are normal; handle send failures locally and clean up connection-scoped resources without overriding the approved grace period.
- Isolate parsing, validation and handler failures per request/frame. One participant or failed integration must not destabilize the room or unrelated features.
- Preserve the existing HTTP and WebSocket envelopes and `domain.action` event naming. Define each message variant once in shared Zod contracts, with discriminated unions and typed payloads; validate inbound and provider responses before use. Do not introduce a new protocol version or response envelope.

### Runtime configuration

- Read environment values only in the relevant configuration/composition boundary. Group settings by concern and expose typed readonly configuration. Validate required values before dependent operations run; defaults must be non-secret and consistent with specifications.
- Respect Workers and Durable Object lifecycles: initialization must be repeatable, critical state recoverable from SQLite and connection attachments, scheduled operations handled by alarms. Do not introduce Node process startup/shutdown handlers or assume a permanently resident process.

## 9. Error handling

Use a small shared Result tuple for expected failures:

```ts
type Result<T, E> = [T, null] | [null, E];
```

- Use typed results for expected operational failures and exceptions for unexpected failures or violated invariants.
- Use stable machine-readable error codes and centralized HTTP/WebSocket error mapping.
- Maintain a client-side message catalog rather than displaying arbitrary server strings.
- Treat caught exceptions as unknown and narrow appropriately; never silently swallow errors or use empty catch blocks.
- Catch only where recovery, translation or cleanup is meaningful. Preserve original causes when wrapping errors.
- Never expose internal exceptions, stack traces or credentials. Use finally for cleanup when appropriate.
- No external error-handling library is required.

- Normalize adapter failures into application error codes at the boundary; domain errors must not depend on HTTP status or third-party exception types. Keep existing wire error contracts unchanged.
- Ensure pending UI operations settle on success, failure or cancellation. Provide feature-local recovery instead of leaving a permanent spinner. Keep diagnostics sanitized; only the client error reporting exception under OQ-19 is approved.

### Handling caught errors

- Keep each `try` block narrow. Identify the failures the operation can produce and account for each one. Group failures only when they require the same response.
- Use `catch (error: unknown)` and narrow with type guards, validated error codes or `instanceof`. Account for thrown values that are not `Error` instances. Avoid matching human-readable messages or casting an unknown value to an expected type.
- Distinguish intentional cancellation, timeout, connectivity loss, authorization failure and invalid data where applicable. For example, a cancelled admission should stop pending work, while a timeout should let the user know the outcome is unconfirmed. Never automatically replay an admission after a timeout.
- Handle every member of a known error union exhaustively. For unrecognized exceptions, rethrow the original value or wrap it with `cause` until a responsible boundary can return a safe failure. Never classify an unknown exception as a routine network failure or report success.
- Never discard a failure with an empty or comment-only catch, a log-only handler, a silent fallback or an ignored promise rejection. If recovery is safe, document why and make the resulting state explicit.
- Use `finally` for unconditional cleanup. Avoid returning from `finally` or letting a cleanup failure mask the original error. Handle cleanup failures separately.
- Test each distinct recovery path and the unexpected-error fallback, including a non-`Error` thrown value. Verify observable outcomes such as settled UI state, released resources and preserved failure information.

## 10. Asynchronous programming and resources

- Prefer async/await. Handle every rejection, including intentional fire-and-forget operations.
- Use Promise.all for independent work; execute sequentially where order matters. Bound concurrency for large workloads.
- Use AbortController for cancellation where supported. Apply explicit external request timeouts.
- Centralize retry mechanics with configurable limits and backoff; retry only transient, safe-to-repeat operations.
- Serialize operations where required, particularly SDP negotiation and playlist updates.
- Resource-owning services expose explicit cleanup. Release listeners, timers, sockets, PeerConnections, tracks and workers when no longer needed.
- Prevent stale asynchronous results from overwriting newer state.

- Bound pending request/correlation maps and release entries on acknowledgement, timeout or disconnect. Match replies to the correct request; do not automatically replay unsafe commands.
- Keep resource ownership explicit. Cleanup should tolerate repeated calls and stale callbacks; release resources in dependency-safe order. Preserve the specified WebSocket grace and media recovery behavior rather than indiscriminately tearing down room state.

## 11. State management

- Create Zustand stores through factories in the client composition root, not module-level singletons.
- Organize stores by domain responsibility, separating authoritative server state from local UI state.
- Subscribe through focused selectors; use named actions for mutations and selectors for computed values.
- Keep network requests and complex asynchronous workflows in services rather than store actions.
- Apply validated WebSocket events and snapshots to server-authoritative state.
- Keep temporary UI state in components. Reset room-scoped stores on departure or termination.
- No browser persistence of application state except the approved theme preference.
- Stores manage state rather than duplicating business logic.

- Store actions perform synchronous immutable updates. Keep domain data, shared interaction state and lifecycle status conceptually distinct; do not store redundant derived indexes unless justified.
- Provide reactive selector access for components and a stable non-reactive store handle for services and callbacks (`getState()` for current values). Do not use React hooks in service code.
- The server is the authority for room data; the Zustand store is its client representation, not a local-first database. Apply snapshots and incremental events according to the contracts, preserving only approved local state on reconnect.

### Events and cross-feature coordination

- Events notify interested consumers after relevant state is consistent; they are not an alternative source of truth. Prefer direct calls, props or selectors for straightforward dependencies.
- If local fan-out genuinely needs an event abstraction, keep it scoped, typed and minimal. Subscriptions return an unsubscribe function; consumers clean up on teardown. No global event bus or external broker is required.
- Keep event payloads small, with enough information to identify the change. Do not broadcast whole stores unnecessarily; retain complete snapshots where the protocol requires them.

## 12. Testing conventions

- Follow red–green–refactor for every testable behavior. Demonstrate bugs with failing regression tests before fixing them.
- Prefer unit tests for business logic and integration tests for system boundaries. Follow the approved testing strategy for component and E2E coverage.
- Inject test fakes instead of mocking modules where DI is possible. Inject clocks and deterministic inputs for time/randomness-dependent behavior.
- Assert observable behavior, use Arrange–Act–Assert and descriptive test names.
- Keep tests independent of execution order. Test components through user interactions with React Testing Library.
- Reuse fixtures and factories without speculative test frameworks.
- Never weaken assertions or change tests simply to make incorrect implementations pass.
- Existing testing requirements and local quality gates remain in force.

- Test pure models and mappers with plain inputs; test services with real store factories and injected recording fakes; test repository queries/mapping with local Durable Object SQLite bindings.
- Test HTTP and WebSocket contracts with valid and malformed payloads, authenticated and unauthorized paths, and relevant request → persistence → acknowledgement/fan-out flows.
- Test hooks and components with scoped providers and a test composition root. Assert accessible roles, interaction behavior, loading/error states and resource teardown where applicable.
- Keep fakes and test fixtures out of production entry points. Do not mock hidden global state as a substitute for fixing a dependency boundary.

## 13. Dependencies and architectural governance

- Prefer native browser, JavaScript and Cloudflare APIs when adequate. Add dependencies only for meaningful value or reduced complexity.
- Evaluate maintenance, security, bundle size and runtime compatibility. Avoid overlapping libraries.
- Commit package-lock.json and use npm ci for reproducible installation.
- Do not upgrade unrelated dependencies or refactor unrelated code during a feature task.
- Record significant architecture decisions, major dependency additions and guideline exceptions as ADRs in `docs/adr/`.
- ADRs explain context, decision, alternatives and consequences. Obtain explicit approval for architectural changes before implementation.
- Routine implementation choices do not require ADRs.

## 14. Styling and UI

- Use Tailwind CSS and shadcn/ui primitives. Centralize semantic tokens through CSS variables for colors, typography, spacing, borders and radii.
- Avoid hardcoded colors or arbitrary values where tokens suffice. Use `cn()` for conditional classes.
- Keep feature components within their features and extract shared components only for genuine reuse.
- Prefer responsive CSS to JavaScript viewport detection.
- Use Lucide React icons and Sonner toasts consistently.
- Preserve semantic HTML, keyboard accessibility and visible focus indicators.
- Avoid inline styles except dynamic values; avoid unnecessary animation and decorative complexity.

- Shared primitives and generic composites must contain no feature-specific business rules or copy. Keep light/dark differences in semantic token values rather than scattered conditional classes.
- Label inputs, hide decorative icons from assistive technology and use accessible dialog/menu primitives. Keep the existing accessibility scope; do not introduce a new compliance target.

## 15. Code hygiene and maintainability

- Remove unused imports, variables, functions, unreachable code and commented-out implementations.
- Do not leave placeholders or incomplete behavior unless explicitly documented.
- Avoid speculative abstractions, unnecessary wrappers and excessive barrel files; prefer explicit imports.
- Avoid mutating arguments. Replace meaningful magic numbers with named constants and separate configuration from business logic.
- Document non-obvious invariants, architecture constraints and public service contracts.
- Use conventional commit prefixes (`feat:`, `fix:`, `refactor:`, `test:`, `docs:`).
- Keep changes scoped to the assigned task. Do not refactor unrelated code.
- Never bypass hooks, weaken tests or suppress lint rules merely to pass checks.
- Do not sacrifice readability for brevity.

## Existing tooling and quality gates

These are retained from the approved project specifications, not imported from the reference project:

- Prettier, ESLint and Husky remain the formatting, linting and hook tools.
- All branches enforce formatting at pre-commit; main additionally enforces lint, type checking and automated tests.
- Use the existing npm scripts and local quality checks. No CI/CD pipeline is required in v1; deployment remains manual.
- Follow the approved implementation, independent review and milestone acceptance workflows in `AGENTS.md` and planning documents.

## Scope of this revision

The client and server playbooks are pattern references, not replacement architecture specifications. Existing approved product behavior, directory layout, data model, wire protocol, deployment workflow and library selections remain authoritative. In particular, do not import local-first persistence, generic optimistic writes, mandatory event buses, broker infrastructure, monorepos, ORM/query builders, Express-style router classes, Node process management, health endpoints, CI/CD, structured logging, rate limiting or alternate response envelopes from the playbooks. Do not mandate inheritance, default exports, or a folder for every component. Introduce new infrastructure or persistent state only through the existing approval process.

## Adoption after M0

The guidelines apply to subsequent implementation. Review the existing implementation (including M0 and any subsequent work) for conflicts before continuing with the next task. Report discrepancies and propose focused corrections; do not silently restructure the project, change approved behavior or mark M0 incomplete. No repository code compliance audit has been performed as part of this revision.
