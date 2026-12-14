# Server Architecture & Coding Patterns

> Reference playbook. Follow DECISIONS.md and the confirmed specifications for Streamlocal requirements.

A reusable reference for building a TypeScript backend that combines an HTTP API, realtime
connections, a relational database, and one or more external stateful services.

This document describes **principles and shapes**, not any particular implementation. Names such as
`<domain>`, `<feature>`, and `ExternalService` are placeholders. Adapt the vocabulary to your
product; keep the boundaries.

---

## 1. How to use this document

- Use the **principles** as non-negotiable design rules.
- Use the **folder structure** as a starting blueprint.
- Use the **patterns** as recipes for common problems (validation, errors, realtime contracts,
  external service coordination, lifecycle).
- Use the **checklists** when adding a feature or bootstrapping a new service.

The goal is a codebase where:

1. Each module has one clear responsibility.
2. Dependencies point inward, never sideways into transport or infrastructure details.
3. Every external input is validated at the boundary.
4. Every cross-process message is a typed contract.
5. Startup, shutdown, and failure behavior are explicit.
6. New features slot into a predictable location.

---

## 2. Core architectural principles

### 2.1 Organize by responsibility, not by file type

Group code by **what it does** (configuration, persistence, transport, domain coordination), not by
technical suffix (`controllers/`, `models/`, `helpers/`). A feature should be discoverable by its
purpose.

### 2.2 Layer the system

A request flows through clear layers:

```text
Transport  ->  Validation / Auth  ->  Application coordination  ->  Persistence / External adapters
(HTTP/WS)      (boundary concerns)     (use-case orchestration)      (repositories, clients)
```

Rules:

- Transport code knows about HTTP/WebSocket primitives and response shapes.
- Application code knows about domain operations and orchestrates collaborators.
- Persistence code knows about the database and query language.
- External adapters know about the third-party protocol.
- No layer reaches around another. A handler does not build SQL. A repository does not send HTTP
  responses. A WebSocket connection does not decide business policy.

### 2.3 Dependency injection through constructors

Every stateful service receives its collaborators through its constructor. Composition happens in a
single **composition root** at startup. Avoid module-level singletons, hidden globals, and
import-time side effects.

```ts
// Composition root (pseudocode)
const config = new Config(); // validates env, fails fast
const db = new Database(config); // exposes repositories
await db.connect();
const auth = new Auth(config, db);
const realtime = new RealtimeServer(app, auth, db, config);
await realtime.start(config.port);
```

Why: testability, explicit dependency graphs, controlled initialization order, and one place to see
the whole system.

### 2.4 Keep persistence behind repositories

All queries live in repositories. Callers invoke intention-revealing methods
(`getById`, `create`, `updateStatus`, `listActive`) instead of composing queries inline.

- One repository per aggregate or table cluster.
- Repositories return domain-shaped values, not raw driver rows.
- Complex reads may use the query builder directly, but still behind a repository method.
- Cross-aggregate workflows that must be atomic belong in a transaction-scoped operation, not in a
  handler.

### 2.5 Validate every external input at the boundary

HTTP bodies, path parameters, query strings, WebSocket frames, environment variables, and messages
from external services are all untrusted.

- Parse with a schema library at the edge.
- Convert schema failures into a consistent, structured error response.
- Never pass unvalidated data deeper into the system.
- Treat schemas as the single source of truth for types (`infer` types from schemas).

### 2.6 Treat messages as contracts

Producers and consumers share typed event definitions and schemas. A message format is an API.

- Centralize event names as constants.
- Define one schema per message variant.
- Model the full set as a discriminated union on `type`.
- Derive TypeScript types from the schemas.
- Validate inbound messages before routing them.
- Keep the contract package versioned and consumable by every participant.

### 2.7 Separate transport concerns from application work

A transport handler should only:

1. Extract and validate input.
2. Authenticate / authorize.
3. Call an application operation.
4. Map the result to a response or event.
5. Forward unexpected failures to centralized error handling.

It should not contain persistence logic, media/session orchestration, or long business flows.

### 2.8 Centralize configuration and fail fast

Read the environment in exactly one configuration layer.

- Validate required values at startup; throw with a clear message if missing.
- Group settings by concern (`database`, `auth`, `server`, `integration`, `limits`).
- Expose typed, readonly configuration objects.
- Never read `process.env` throughout the codebase.
- Keep secrets out of source control and out of logs.

### 2.9 Make lifecycle explicit

Startup and shutdown are first-class concerns:

- Connect dependencies in a deterministic order.
- Start listening only after critical dependencies are ready.
- Handle termination signals and close connections gracefully.
- Handle unhandled rejections and uncaught exceptions by logging and shutting down.
- Provide health endpoints that distinguish process liveness from dependency readiness.

### 2.10 Isolate failures at boundaries

Every long-lived connection (socket, external client, timer) needs an error boundary. A failure in
one user's message must not crash the process or leak into another connection.

- Wrap handlers so thrown errors become structured client errors.
- Catch and log errors around external event processing.
- Clean up per-connection resources on close.
- Use bounded retries only for transient failures.

---

## 3. System shape

A typical deployment has four kinds of participants:

```text
 Client(s) ── HTTP ───────────────► Application server ──► Relational database
     │                                     │
     │◄── realtime events ─────────────────┤
     │                                     │
     │── media / streams ──► External service (stateful, protocol-specific)
     │                                     │
     └─────────────────────────────────────┘
```

- **Application server**: authentication, validation, orchestration, persistence, event fan-out.
- **Database**: durable state and queryable history.
- **External service(s)**: specialized stateful systems (media routing, queues, caches, third-party
  APIs) reached through adapters.
- **Clients**: consume HTTP and realtime contracts.

Recommended repository layout (monorepo):

```text
repo/
├── apps/
│   ├── server/                 # Backend application
│   └── client/                 # Frontend application
├── packages/
│   └── contracts/              # Shared schemas, event names, and types
├── infrastructure/             # Deployment and runtime configuration
├── docs/                       # Architecture and operational documentation
├── scripts/                    # Operational / developer tooling
├── package.json                # Workspace scripts
└── pnpm-workspace.yaml         # Workspace definition
```

Why a monorepo: the contract package can be consumed by both server and client, keeping message
formats and validation in lockstep without publishing to a registry.

---

## 4. Reference server folder structure

The following tree is a blueprint. Rename leaves to match your domain; preserve the boundaries.

```text
server/
├── src/
│   ├── index.ts                # Composition root: build, connect, start, shut down
│   │
│   ├── core/
│   │   ├── config/             # Env parsing, validation, typed settings
│   │   ├── database/           # Connection, schema, migrations, repositories
│   │   │   ├── schema.ts       # Table definitions, enums, relations
│   │   │   ├── types.ts        # Inferred row types and domain value objects
│   │   │   ├── migrate.ts      # Standalone migration entry point
│   │   │   ├── migrations/     # Generated, ordered migration files
│   │   │   └── repositories/   # One module per aggregate / table cluster
│   │   ├── auth/               # Token issuance and verification
│   │   ├── http/               # HTTP transport
│   │   │   ├── app.ts          # Middleware, route mounting, 404, error handler
│   │   │   ├── routers/        # Router classes grouped by domain
│   │   │   │   └── <domain>/   # Routes, handlers, route-local middleware
│   │   │   └── types/          # Request augmentation, transport-only types
│   │   ├── realtime/           # WebSocket transport
│   │   │   ├── server.ts       # Upgrade auth, connection registry, routing
│   │   │   ├── types.ts        # Authenticated connection, event payload types
│   │   │   └── utils.ts        # Error formatting, connection helpers
│   │   ├── messaging/          # Pub/sub abstraction for fan-out
│   │   ├── integrations/       # Adapters to external stateful services
│   │   │   ├── client/         # Low-level protocol client
│   │   │   └── coordinator/    # Session / resource orchestration
│   │   └── domain/             # Optional: pure business services, policies
│   │
│   ├── lib/                    # Self-contained algorithms and processing pipelines
│   ├── utility-types/          # Shared custom error and utility types
│   └── utils/                  # Generic helpers (retry, backoff, formatting)
│
├── scripts/                    # Operational and developer scripts
├── public/                     # Static assets and generated docs
├── <runtime-data-dirs>/        # Uploads, processed artifacts, logs (not committed)
├── migrations/                 # If generated outside src
├── tests/ or __tests__/        # Integration and unit test setup
├── Dockerfile
├── eslint.config.js
├── tsconfig.json
└── package.json
```

### 4.1 What belongs where

| Location                        | Responsibility                                              | Must not contain                                      |
| ------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------- |
| `index.ts`                      | Wire dependencies, connect, start, register shutdown        | Business logic, routes                                |
| `core/config`                   | Env validation and typed config                             | Feature logic, database access                        |
| `core/database/schema`          | Tables, enums, relations, indexes                           | Queries, HTTP concerns                                |
| `core/database/repositories`    | Query composition, persistence mapping                      | Response formatting, auth decisions                   |
| `core/auth`                     | Token creation/verification, request credential extraction  | Business authorization policy                         |
| `core/http/routers`             | Route wiring, validation, auth checks, response mapping     | SQL, external protocol calls                          |
| `core/realtime`                 | Upgrade auth, connection registry, message routing, fan-out | Query building, protocol details of external services |
| `core/integrations/client`      | One protocol conversation with an external service          | HTTP responses, DB policy                             |
| `core/integrations/coordinator` | Multi-step orchestration across client + repositories       | Raw transport handling                                |
| `core/messaging`                | Publish/subscribe abstraction                               | Domain decisions                                      |
| `lib`                           | Pure, self-contained processing libraries                   | Application wiring                                    |
| `utilities`                     | Small generic helpers                                       | Domain concepts                                       |

### 4.2 Dependency direction

```text
                index (composition root)
                        │
        ┌───────────────┼────────────────┐
        ▼               ▼                ▼
     http/app       realtime/server   integrations
        │               │                │
        ▼               ▼                ▼
     routers  ───►  domain services  ◄── repositories
        │               │                │
        └───────────────┴────────────────┘
                        ▼
                  config / contracts
```

- `index` depends on everything.
- Transport depends on domain and persistence interfaces.
- Domain depends on persistence interfaces and contracts.
- Persistence and integrations depend on config and primitives.
- Nothing depends on `index`.
- `contracts` depends on nothing application-specific.

---

## 5. Request and event lifecycles

### 5.1 HTTP request lifecycle

```text
Request
  → global middleware (CORS, body parsing, logging)
  → route match
  → auth middleware (verify token, attach principal)
  → authorization middleware (ownership / role checks)
  → schema validation (params, query, body)
  → handler
      → repository / application operation
      → publish side effects if needed
  → success response (consistent envelope)
  → on throw: next(error) → centralized error handler
```

Handler skeleton:

```ts
async handle(req, res, next) {
  try {
    const params = paramsSchema.parse(req.params);
    const body = bodySchema.parse(req.body);

    const result = await this.service.execute({
      ...params,
      ...body,
      actorId: req.userId!,
    });

    res.status(200).json({ message: "OK", data: result });
  } catch (error) {
    if (error instanceof ZodError) {
      res.status(400).json(toValidationError(error));
      return;
    }
    next(error);
  }
}
```

### 5.2 Realtime connection lifecycle

```text
Upgrade request
  → verify endpoint path
  → extract credential
  → verify token
  → load principal and resolve scope (room/tenant/session)
  → accept upgrade, attach principal to connection
  → register in connection registry
  → mark presence / open per-connection resources
  → send connection acknowledgement
  → notify peers
  → on frame: parse → validate → route by event type → handle
  → on close/error: clean up resources, update presence, notify peers
```

Routing pattern:

```ts
private routeMessage(conn: AuthenticatedConnection, message: ClientMessage) {
  switch (message.type) {
    case Events.SEND_MESSAGE:
      return this.handleSendMessage(conn, message.data);
    case Events.SUBSCRIBE:
      return this.handleSubscribe(conn, message.data);
    // ...
    default:
      return this.sendError(conn, "Unknown message type");
  }
}
```

### 5.3 External service event lifecycle

Stateful external services usually reply asynchronously and correlate replies with a
client-generated transaction identifier.

```text
Client action
  → create transaction id
  → persist transaction record (id, actor, intent, correlation data)
  → send request to external service
  → return immediately / await ack

External event
  → validate event shape
  → look up transaction by transaction id
  → resolve actor and context
  → update local state
  → emit realtime event(s) to affected users
  → delete or expire transaction
```

This pattern turns a request/response protocol into a reliable, restart-tolerant workflow.

---

## 6. Coding patterns

### 6.1 Class-based services with constructor injection

Use classes for stateful collaborators (services, repositories, routers, adapters). Use plain
functions for pure logic.

```ts
export default class ThingService {
  constructor(
    private readonly db: Database,
    private readonly config: Config,
    private readonly events: EventBus,
  ) {}
}
```

- Dependencies are `readonly` and private unless intentionally exposed.
- Avoid service locators and `import`-time instantiation.
- Keep constructors cheap; do async work in an explicit `connect()` / `start()`.

### 6.2 Router as a class

Each domain router:

1. Owns the framework's router instance.
2. Receives collaborators in its constructor.
3. Declares routes in a `setupRoutes()` method.
4. Exposes the router via `getRouter()`.

```ts
export default class WidgetRouter {
  private router = createRouter();

  constructor(private readonly deps: Deps) {
    this.setupRoutes();
  }

  private setupRoutes() {
    this.router.get("/:id", this.getOne.bind(this));
    this.router.post(
      "/:id/actions",
      this.authenticate.bind(this),
      this.authorize.bind(this),
      this.act.bind(this),
    );
  }

  public getRouter() {
    return this.router;
  }
}
```

Bind handlers with `.bind(this)` so route-local methods keep the instance context.

### 6.3 Middleware composition

- Global middleware: CORS, body parsing, request logging, request ID, security headers.
- Router-local middleware: authentication and authorization for specific routes.
- Validation happens inside the handler or in a dedicated validation middleware.
- Always call `next(error)` for unexpected failures.
- Keep middleware small and focused on one boundary concern.

### 6.4 Consistent response envelopes

Pick one success shape and one error shape and use them everywhere.

Success:

```json
{ "message": "Human-readable outcome", "data": {} }
```

Validation error:

```json
{
  "error": "Validation failed",
  "details": {
    "type": "validation",
    "fields": [{ "field": "name", "message": "Required", "code": "too_small" }]
  }
}
```

Operational error:

```json
{ "error": "Resource not found" }
```

Consistency lets clients implement one response parser and one error renderer.

### 6.5 Domain errors with status codes

Define a small `CustomError` (or typed result union) carrying an HTTP status and a safe message.
Throw it from application code; let the global handler translate it.

```ts
export default class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    Object.setPrototypeOf(this, AppError.prototype);
  }
}
```

- Expected failures: throw `AppError`.
- Unexpected failures: let them bubble; the handler returns a generic 500 and logs details.
- Never leak stack traces or internal messages to clients.

### 6.6 Schema-first contracts

- Define request/response schemas in a shared package.
- Infer payload types from schemas.
- Export validation helpers for both HTTP and realtime.
- Keep event names centralized as `as const` objects.
- Build discriminated unions for message families.
- Validate outbound external-service payloads too when they cross a boundary.

```ts
export const Events = {
  CREATE: "create",
  UPDATE: "update",
} as const;

export const createSchema = z.object({ name: z.string().min(1) });
export type CreatePayload = z.infer<typeof createSchema>;

export const MessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal(Events.CREATE), data: createSchema }),
  // ...
]);
```

### 6.7 Repository methods, not query soup

```ts
// Good: callers express intent
const user = await this.users.getById(id);
await this.users.setConnectionStatus(id, true);

// Avoid: query construction scattered through handlers
db.select().from(users).where(eq(users.id, id));
```

Repository design heuristics:

- Return `null` for missing single records.
- Return arrays for lists.
- Use explicit select lists for public projections when the table is wide.
- Keep transaction boundaries in a dedicated repository or a unit-of-work wrapper.
- Map rows to domain types at the repository edge.

### 6.8 Adapter + coordinator split for external systems

When integrating a stateful external system, split into two modules:

- **Client/adapter**: speaks the wire protocol, owns the connection, tracks low-level resources,
  and exposes intention-revealing methods.
- **Coordinator/manager**: owns multi-step workflows, combines the adapter with repositories, and
  translates external events into application events.

```text
Coordinator ──uses──► Adapter ──speaks──► External service
     │
     └──uses──► Repositories
     └──emits──► Application events / realtime fan-out
```

Benefits: the protocol can change without touching business flows; workflows can be tested by
mocking the adapter.

### 6.9 Transaction correlation for async protocols

For request/response protocols that reply later:

1. Generate a unique transaction id per action.
2. Persist a pending transaction with actor, intent, and context.
3. Send the request with that id.
4. On reply, validate the shape and look up the transaction.
5. Perform the follow-up action.
6. Remove the transaction.
7. Expire stale transactions periodically.

This is the backbone of restart-safe, multi-step integrations.

### 6.10 Pub/sub for fan-out

Do not iterate over connections across unrelated layers. Publish a scoped event to a channel and let
the realtime layer subscribe and deliver.

```text
HTTP handler ──publish──► channel(scope, event)
                                  │
Realtime layer ──subscribe────────┘
    → select target connections
    → deliver framed message
```

Benefits:

- HTTP and realtime code stay decoupled.
- The transport can be swapped (in-memory, broker, managed queue) behind one interface.
- Delivery policy (exclude sender, only active participants, tenant scoping) lives in one place.

### 6.11 Connection registry

Keep an explicit map from principal identifier to live connection.

- Register on successful upgrade/connection.
- Deregister on close/error.
- Check `readyState` before sending.
- Treat missing connections as normal, not fatal.
- Clean up all per-connection resources (files, timers, subscriptions) on close.

### 6.12 Error boundaries for sockets

Wrap every message handler so one bad frame cannot escape:

```ts
private boundary(conn: Connection, handler: (...args: unknown[]) => Promise<void>) {
  return async (...args: unknown[]) => {
    try {
      await handler(...args);
    } catch (error) {
      this.sendError(conn, toSafeMessage(error));
    }
  };
}
```

Also convert schema errors and JSON parse errors into user-friendly messages.

### 6.13 Configuration as a typed object

```ts
export default class Config {
  public readonly database: DatabaseConfig;
  public readonly auth: AuthConfig;
  public readonly server: ServerConfig;

  constructor() {
    this.database = this.readDatabase();
    this.auth = this.readAuth();
    this.server = this.readServer();
  }
}
```

- One method per concern.
- Throw on missing required values.
- Provide safe defaults only for non-secret, non-critical settings.
- Expose boolean helpers (`isProduction()`) instead of scattering string comparisons.

### 6.14 Startup and shutdown sequence

```ts
async function main() {
  const config = new Config(); // validate env
  ensureDirectories(config.paths); // filesystem prerequisites
  const db = new Database(config);
  await db.connect(); // fail fast
  const auth = new Auth(config, db);
  const bus = new EventBus();
  await bus.connect();
  const app = new HttpApp(config, db, auth, bus);
  const realtime = new RealtimeServer(app.getApp(), auth, db, bus, config);
  await realtime.start(config.server.port);

  const shutdown = async () => {
    await realtime.stop();
    await bus.disconnect();
    await db.close();
    process.exit(0);
  };

  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  process.on("unhandledRejection", (reason) => {
    log(reason);
    shutdown();
  });
  process.on("uncaughtException", (error) => {
    log(error);
    shutdown();
  });
}
```

Rules:

- Do not listen before critical dependencies are connected.
- Register shutdown handlers once, in the composition root.
- Make shutdown idempotent.
- Close in reverse order of initialization.

### 6.15 Retry only transient operations

Centralize retry/backoff in a small utility.

```ts
await retry(() => dependency.read(), { attempts: 3, delayMs: 500 });
```

- Retry idempotent reads and transient failures.
- Do not retry validation failures or authorization failures.
- Bound attempts and delay.
- Log final failure with context.

### 6.16 Standardize data at boundaries

External systems return provider-specific shapes. Map them to one internal shape before emitting to
clients.

```ts
interface StandardizedEntity {
  id: string;
  ownerId: string;
  state: "active" | "inactive";
  // ...
}
```

- One mapper per external payload family.
- Filter invalid records rather than leaking them downstream.
- Enrich with local data from repositories when needed.

---

## 7. Naming and module conventions

- **Folders**: lowercase, singular or plural consistently (`repositories`, `routers`, `types`).
- **Files**: kebab-case for multiword names; `index.ts` for a module's public surface.
- **Classes**: PascalCase, noun-based (`RoomRouter`, `Database`, `AuthService`).
- **Functions/methods**: camelCase, verb-based (`createToken`, `getById`, `broadcastToScope`).
- **Interfaces/types**: PascalCase; avoid `I` prefixes.
- **Constants**: `UPPER_SNAKE_CASE` for event names and channel names.
- **Modules**: default-export classes; named-export pure functions and types.
- **Imports**: use explicit `.js` extensions when emitting ESM; keep import order stable
  (external, internal absolute, internal relative, types).
- **Barrels**: use `index.ts` to define a module's public API; avoid deep imports across modules.

TypeScript discipline:

- `strict: true`.
- Explicit return types on public methods.
- No `any` at module boundaries; use `unknown` plus schema parsing.
- Prefer unions and literal types to booleans-for-everything.
- Derive types from schemas and database definitions; do not duplicate them by hand.
- Augment framework request types in a dedicated declaration file.

---

## 8. Data modeling patterns

### 8.1 Schema organization

- Define enums near the tables that use them.
- Define tables in dependency order; avoid circular references by allowing nullable foreign keys and
  filling them in later.
- Add relations after table definitions.
- Use database-generated IDs (UUID or serial) and timestamps (`createdAt`, `updatedAt`).
- Use `onDelete` behavior explicitly (`cascade`, `set null`, `restrict`).
- Prefer immutable audit fields; use `updatedAt` auto-update where supported.

### 8.2 Infer types from the schema

```ts
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
```

Keep domain value objects and DTOs separate when the wire shape differs from the row shape.

### 8.3 Migrations

- Generate migrations from schema changes; never hand-edit generated files unless necessary.
- Commit migrations in order with their metadata snapshots.
- Run migrations as a separate step before starting the application.
- Keep a standalone migration entry point usable by operators and CI.
- Treat migrations as append-only: fix forward, do not rewrite history.

### 8.4 Ephemeral state in durable storage

External session state (connections, handles, transactions) may still need local records for
restart recovery, diagnostics, and coordination. Persist:

- Session/resource identifiers.
- Ownership and scope.
- Lifecycle flags (`active`, `connected`, `joined`).
- Pending transactions and their context.

Then reconcile with the external system on reconnect.

---

## 9. Testing strategy

- **Unit tests**: pure functions, mappers, validators, policies.
- **Repository tests**: against a real or containerized database; verify queries and mappings.
- **Transport tests**: HTTP handlers with a test client; WebSocket flows with a test socket.
- **Integration tests**: full request → persistence → event flow.
- **Contract tests**: ensure shared schemas accept known-good payloads and reject malformed ones.

Conventions:

- Keep test setup in one place (environment, database lifecycle).
- Exclude generated migrations and bootstrap files from coverage.
- Prefer deterministic tests; inject clocks/IDs where time matters.
- Test error paths as deliberately as success paths.

---

## 10. Observability and operations

- Log at boundaries: startup, shutdown, connection open/close, validation failures, external
  service errors, transaction mismatches.
- Include correlation identifiers (request id, connection id, transaction id, tenant id).
- Never log secrets, tokens, or full credentials.
- Expose health endpoints:
  - liveness: process is running.
  - readiness: database and critical dependencies reachable.
  - detailed: dependency status plus build/runtime metadata.
- Provide a machine-readable API spec and a human-readable protocol reference.
- Keep logs structured enough to grep by identifier.

---

## 11. Security patterns

- Authenticate at the transport edge; attach a verified principal to the request/connection.
- Authorize in a separate step (ownership, role, tenant membership).
- Use short-lived, scoped tokens; separate secrets per token audience.
- Validate every payload before use.
- Reject unknown message types and malformed frames explicitly.
- Do not trust client-supplied identifiers for ownership; verify against persisted state.
- Rate-limit and bound payload sizes at the reverse proxy or transport layer.
- Generate time-limited credentials for external relays/services on demand.
- Keep CORS and allowed headers explicit.

---

## 12. Guardrails and anti-patterns

Avoid:

- Import-time database connections or service instantiation.
- Business logic in routers or WebSocket handlers.
- SQL/queries scattered outside repositories.
- Reading `process.env` outside the config layer.
- Duplicating message/type definitions between client and server.
- Passing raw external payloads directly to clients.
- Fire-and-forget promises without error handling.
- Unbounded retries, timers, or transaction maps.
- Shared mutable module-level state.
- Silent catch blocks.
- Mixing transport response objects into domain services.
- Letting one connection's failure crash the process.

Prefer:

- Explicit composition root.
- Constructor injection.
- Boundary validation.
- Contract-first shared types.
- Repository abstractions.
- Centralized errors and responses.
- Explicit lifecycle and cleanup.
- Small, focused modules with one reason to change.

---

## 13. Checklist: adding a feature

1. **Contract**: add request/reply schemas and event names to the shared package.
2. **Persistence**: add or update schema, generate a migration, add repository methods.
3. **Application**: add a service/coordinator operation if the flow spans collaborators.
4. **Transport**:
   - HTTP: add a route, validation, auth middleware, handler mapping.
   - Realtime: add an event case, validation, handler, and fan-out.
5. **Errors**: use the domain error type; ensure the global handler maps it.
6. **Side effects**: publish events through the messaging abstraction; do not reach into connections.
7. **Cleanup**: remove per-connection resources, expire transactions, update lifecycle flags.
8. **Observability**: log key transitions and failures with identifiers.
9. **Tests**: unit for logic, integration for transport + persistence.
10. **Docs**: update the API spec and protocol reference.

---

## 14. Checklist: bootstrapping a new service from this blueprint

1. Create the workspace layout (`apps/`, `packages/contracts`).
2. Add strict TypeScript, linting, formatting, and workspace scripts.
3. Implement the config layer with startup validation.
4. Add the database module: connection, schema, repositories, migration entry point.
5. Add auth: token issue/verify, request credential extraction.
6. Add HTTP app: middleware, routers, response envelope, global error handler.
7. Add realtime server: upgrade auth, registry, message router, error boundary, cleanup.
8. Add external adapter + coordinator if a stateful integration is required.
9. Add the messaging abstraction and wire fan-out.
10. Write the composition root: connect, start, shutdown.
11. Add health endpoints and structured logging.
12. Add tests and a CI pipeline (typecheck, lint, test, build, migrate).
13. Add containerization and deployment configuration.
14. Document the architecture, contracts, and operational procedures.

---

## 15. Adaptation notes

This blueprint is intentionally stack-agnostic. When adapting it:

- Swap the HTTP framework; keep the router-per-domain and handler-thin shape.
- Swap the WebSocket library; keep upgrade auth, registry, routing, and error boundaries.
- Swap the ORM; keep schema-first definitions, migrations, and repository boundaries.
- Swap the in-memory event bus for a broker; keep the publish/subscribe interface stable.
- Swap the external service adapter; keep the coordinator workflow and transaction correlation.
- Keep the shared contract package regardless of language, as long as both sides can validate the
  same message shapes.

The invariant is the **shape of the boundaries**, not the choice of libraries.
