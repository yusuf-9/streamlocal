# Client Architecture Playbook

> Reference playbook. Follow DECISIONS.md and the confirmed specifications for Streamlocal requirements.

> A reusable guide to the folder structure, layering, and coding patterns used in a
> feature-first React/TypeScript client. The names here are deliberately generic so the
> playbook can be copied into a different product without carrying any domain baggage.

---

## Table of Contents

1. [Purpose and How to Use This Guide](#1-purpose-and-how-to-use-this-guide)
2. [Architecture at a Glance](#2-architecture-at-a-glance)
3. [Core Principles](#3-core-principles)
4. [The Layer Model](#4-the-layer-model)
5. [Folder Structure](#5-folder-structure)
6. [Anatomy of a Feature Module](#6-anatomy-of-a-feature-module)
7. [State Management Pattern](#7-state-management-pattern)
8. [Dependency Injection / Composition Root](#8-dependency-injection--composition-root)
9. [Service Layer Pattern](#9-service-layer-pattern)
10. [Domain Model Pattern](#10-domain-model-pattern)
11. [Hook / Controller Pattern](#11-hook--controller-pattern)
12. [Component Composition Patterns](#12-component-composition-patterns)
13. [Constants, Configuration, and Types](#13-constants-configuration-and-types)
14. [API and Infrastructure Adapters](#14-api-and-infrastructure-adapters)
15. [Event-Driven Cross-Cutting Updates](#15-event-driven-cross-cutting-updates)
16. [Persistence and Local-First Behavior](#16-persistence-and-local-first-behavior)
17. [Bootstrapping and Application Lifecycle](#17-bootstrapping-and-application-lifecycle)
18. [Error Handling](#18-error-handling)
19. [Styling and Theming](#19-styling-and-theming)
20. [Naming and File Conventions](#20-naming-and-file-conventions)
21. [Testing Strategy](#21-testing-strategy)
22. [End-to-End Data Flow](#22-end-to-end-data-flow)
23. [Extension Recipes](#23-extension-recipes)
24. [Guardrails and Anti-Patterns](#24-guardrails-and-anti-patterns)
25. [Porting Checklist for a New Project](#25-porting-checklist-for-a-new-project)
26. [Where Does This Code Belong?](#26-where-does-this-code-belong)
27. [Glossary](#27-glossary)

---

## 1. Purpose and How to Use This Guide

This document describes an architecture style, not a specific application. It answers:

- How should the client be divided into folders?
- Which layer is allowed to depend on which?
- Where should state live, and where should business logic live?
- How do UI components stay small while features stay cohesive?
- How do we keep the domain independent from frameworks, storage, and transport?
- How do we add a new feature without editing unrelated code?

Use it in three ways:

1. **As a scaffolding blueprint** when starting a new client.
2. **As a review checklist** when a change feels like it is in the wrong place.
3. **As a decision guide** when choosing between a hook, a service, a model, or a store.

The patterns are framework-agnostic in spirit. Concrete examples use React, TypeScript,
an external store, and a component library, but each can be replaced without changing the
architecture.

---

## 2. Architecture at a Glance

```
┌──────────────────────────────────────────────────────────────────┐
│                        Entry / App Shell                         │
│  bootstrap → global providers → feature root → loading gate      │
└───────────────────────────────┬──────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────┐
│                         Feature Module                           │
│                                                                  │
│   Components  ──uses──▶  Hooks  ──uses──▶  Services / Models      │
│       │                    │                     │               │
│       │                    ├──reads─────────────┤               │
│       │                    ▼                     ▼               │
│       │              External Store      Infrastructure          │
│       │             (single source        (HTTP, storage,        │
│       │              of UI truth)          events, clock, …)     │
│       │                                                          │
│       └──renders──▶  Shared UI primitives + design tokens        │
└──────────────────────────────────────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────┐
│                    Cross-Cutting Common Layer                    │
│  design system · generic hooks · utilities · config · providers  │
│  models · base services · styles                                 │
└──────────────────────────────────────────────────────────────────┘
```

**Key idea:** dependencies point _inward and downward_:

```
UI → hooks → application services → domain models
                  │
                  ├── state store
                  └── infrastructure adapters
```

A component never talks to storage, HTTP, or a model directly. It talks to a hook.
A hook talks to services and reads state. A service orchestrates the store and
infrastructure. A model performs domain computation and knows nothing about rendering.

---

## 3. Core Principles

### 3.1 Feature-first, not type-first

Group code by **business capability**, not by technical category. A feature owns its
components, state, services, models, types, and constants. Shared code lives in a common
layer and is imported by features; features never reach into each other's internals.

### 3.2 One source of truth per concern

- **UI/domain state** lives in one external store per feature.
- **Persistent state** is a mirror of the store, not a second source of truth.
- **Server state** is fetched through services and written into the store.
- **Derived state** is computed, never stored twice.

### 3.3 Separate _what_ from _how_

| Concern                     | Lives in       | Knows about                   |
| --------------------------- | -------------- | ----------------------------- |
| What the user sees          | Components     | Props, hooks, design system   |
| What happens on interaction | Hooks          | Store, services, events       |
| What the operation means    | Services       | Store, persistence, APIs      |
| How the domain is computed  | Models         | Domain types and data         |
| How bytes move              | Infrastructure | Libraries, endpoints, storage |

### 3.4 Explicit composition over hidden globals

Services, stores, and infrastructure are **constructed in one composition root** and
passed down through context. Components consume them through hooks. Nothing imports a
singleton directly unless it is genuinely stateless (utilities, pure config).

### 3.5 Configuration over conditionals

Variants of a domain concept are described by **data** (maps, descriptors, defaults,
registries) rather than long `if/else` or `switch` chains spread across the UI. Adding a
variant should mean adding an entry, not editing ten components.

### 3.6 Local reasoning

A developer should be able to understand a component by reading its folder:
`index.tsx`, its `hooks/`, its `sections/`, its `components/`, its `constants/`, its
`types/`, and its `utils/`. If understanding it requires jumping across five unrelated
feature folders, the boundary is wrong.

### 3.7 Predictable data flow

```
user event → handler in hook → service command → store update → re-render
                                      │
                                      ├── persistence mirror
                                      └── domain event
```

Async work is explicit, errors are surfaced, and side effects have clean-up.

### 3.8 Small public surfaces

Every module and component folder exposes one entry point (`index.ts` / `index.tsx`).
Internal files are private by convention. Barrel files are used intentionally, not
everywhere.

### 3.9 Optimize for deletion and addition

A feature should be removable by deleting one folder and one composition line.
A feature should be addable by creating one folder and one composition line. The common
layer must not accumulate feature-specific knowledge.

### 3.10 Boring, explicit code

Prefer clear names, plain functions, explicit types, and direct control flow. Avoid
clever indirection. The architecture provides the flexibility; the code inside each layer
should stay simple.

---

## 4. The Layer Model

### 4.1 Layers and responsibilities

| #   | Layer                    | Responsibility                                                                       | May depend on                               |
| --- | ------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------- |
| 1   | **Entry / Shell**        | Mount the app, install global providers, select the active feature                   | Common providers, feature root              |
| 2   | **Feature Root**         | Compose the feature's providers and layout; own the public surface                   | Feature contexts, feature components        |
| 3   | **Components**           | Render UI, wire user events to hook handlers                                         | Hooks, shared UI, types, utils              |
| 4   | **Hooks**                | Orchestrate state, services, events, and local UI state                              | Store, services, events, models, utils      |
| 5   | **Store**                | Hold feature state and synchronous mutations                                         | Types, constants, pure utils                |
| 6   | **Application Services** | Execute use cases; coordinate store + persistence + domain + events                  | Store handle, models, infrastructure, types |
| 7   | **Domain Models**        | Pure domain computation and transformation                                           | Types, constants, pure utils                |
| 8   | **Infrastructure**       | Talk to the outside world: HTTP, storage, events, files, browser APIs                | Third-party libraries, config               |
| 9   | **Common / Shared**      | Design system, generic hooks, utilities, base providers, base models, config, styles | Third-party libraries only                  |
| 10  | **API Adapters**         | Thin typed functions over endpoints                                                  | HTTP wrapper, types                         |

### 4.2 Dependency rules

**Allowed**

- Component → Hook → Service / Model / Store
- Service → Store / Model / Infrastructure / API
- Model → Types / Constants / pure Utils
- Any layer → Common
- Feature Root → Feature internals

**Forbidden**

- Component → Storage / HTTP / DOM persistence directly
- Component → Service instantiation (`new Service()` inside a component)
- Model → Store writes (models may _read_; they must not mutate)
- Model → React, JSX, hooks, or UI libraries
- Service → JSX or component state
- Common → Feature internals
- Feature A → Feature B internals (only public entry points, and only if truly required)
- Store → async I/O or network calls (async orchestration belongs in services)
- Infrastructure → Feature UI

### 4.3 Dependency direction

```
        ┌──────────────┐
        │    Common    │  ← everyone may import
        └──────────────┘
                ▲
                │
   ┌────────────┴─────────────┐
   │                          │
┌──┴─────────┐        ┌───────┴────────┐
│ Components │        │ Infrastructure │
└──┬─────────┘        └───────▲────────┘
   │                          │
   ▼                          │
┌──────────────┐        ┌──────┴───────┐
│    Hooks     │───────▶│   Services   │
└──────┬───────┘        └──────┬───────┘
       │                       │
       ▼                       ▼
┌──────────────┐        ┌──────────────┐
│    Store     │◀───────│    Models    │
└──────────────┘        └──────────────┘
```

### 4.4 Why these boundaries?

- **Testability:** Models and services are plain TypeScript; they can be tested without
  rendering.
- **Replaceability:** The store, HTTP client, or storage engine can be swapped behind
  interfaces/adapters.
- **Blast radius:** A UI redesign does not touch business logic; a persistence migration
  does not touch components.
- **Parallel work:** Multiple developers can work in separate feature modules with low
  conflict.

---

## 5. Folder Structure

### 5.1 Top-level structure

```
src/
├── main.tsx                    # Browser entry: mount the app
├── app/                        # Composition shell: global providers + root feature
│   └── index.tsx
│
├── common/                     # Shared, feature-agnostic code
│   ├── components/
│   │   ├── ui/                 # Design-system primitives (button, dialog, input…)
│   │   ├── error-boundary/     # Generic resilience components
│   │   ├── confirmation-dialog/
│   │   └── loading-overlay/
│   ├── config/                 # Environment and infrastructure constants
│   ├── hooks/                  # Generic, reusable hooks
│   ├── models/                 # Shared error/domain primitives
│   ├── providers/              # Global cross-cutting providers (theme, confirm…)
│   ├── services/               # Base infrastructure services (HTTP, events…)
│   ├── styles/                 # Global CSS, design tokens, theme variables
│   └── utils/                  # Pure helpers (format, id, class merge, retry…)
│
└── modules/                    # Feature modules
    └── <feature>/
        ├── index.tsx           # Public entry: composes the feature
        ├── api/                # Thin typed endpoint wrappers
        ├── components/         # Feature UI
        ├── constants/          # Feature constants, defaults, registries
        ├── contexts/           # Feature-scoped React contexts (store, DI)
        ├── models/             # Domain models / strategies
        ├── services/           # Application services / use cases
        ├── store/              # External store factory
        ├── types/              # Feature domain types
        └── utils/              # Feature-specific pure helpers
```

### 5.2 Why `common/` and `modules/`?

- `common/` answers: _"Would another feature, or a different product, want this?"_
  If yes, it belongs here. It must never mention a feature name.
- `modules/` answers: _"Does this describe one business capability?"_
  If yes, it belongs in exactly one module.

A useful litmus test:

| Question                                                          | Destination                    |
| ----------------------------------------------------------------- | ------------------------------ |
| Is it a generic button, dialog, or token?                         | `common/components/ui`         |
| Is it a reusable browser hook (`useLocalStorage`, `useDebounce`)? | `common/hooks`                 |
| Is it a pure helper with no domain knowledge?                     | `common/utils`                 |
| Is it a domain entity or value object?                            | `modules/<feature>/types`      |
| Is it a use case ("save X", "share Y")?                           | `modules/<feature>/services`   |
| Is it a computation over domain data?                             | `modules/<feature>/models`     |
| Is it UI for one feature only?                                    | `modules/<feature>/components` |

### 5.3 Component folder anatomy

Every non-trivial component gets a folder, not a single file. The folder is the unit of
local reasoning.

```
components/
└── <component-name>/
    ├── index.tsx              # Default export, thin public wrapper
    ├── hooks/                 # Component-specific controller hooks
    │   └── use-<concern>.ts
    ├── sections/              # Large internal regions / steps
    │   └── <section>/
    │       ├── index.tsx
    │       ├── components/
    │       ├── hooks/
    │       ├── constants/
    │       └── types/
    ├── components/            # Small private child components
    │   └── <child>/
    │       └── index.tsx
    ├── constants/             # Labels, step definitions, local maps
    ├── types/                 # Local-only types
    └── utils/                 # Local-only pure helpers
```

**Rules**

- `index.tsx` is the only public entry. Avoid deep imports into a component's internals
  from outside the feature.
- A folder may omit `hooks/`, `types/`, etc. when empty. Do not create empty ceremony.
- If a child component is reused outside its parent, promote it to
  `components/<child>/` at the nearest appropriate level.
- If a child is only meaningful inside one section, keep it in that section's
  `components/`.

### 5.4 Naming conventions for folders

| Folder        | Contains                             | Example                     |
| ------------- | ------------------------------------ | --------------------------- |
| `components/` | Renderable UI                        | `chart-canvas/`, `toolbar/` |
| `hooks/`      | Hook files named `use-*.ts`          | `use-selection.ts`          |
| `sections/`   | Large layout regions or wizard steps | `settings-panel/`           |
| `services/`   | One folder per cohesive service      | `workspace-service/`        |
| `models/`     | One folder per domain strategy       | `line-strategy/`            |
| `store/`      | Store factory and selectors          | `editor.store.ts`           |
| `contexts/`   | Provider + consumer hooks            | `editor.context.tsx`        |
| `types/`      | Domain type modules                  | `entity.ts`, `index.ts`     |
| `constants/`  | Frozen maps, defaults, descriptors   | `events.ts`, `defaults.ts`  |
| `utils/`      | Pure functions                       | `format.ts`                 |
| `api/`        | Endpoint functions                   | `index.ts`                  |

### 5.5 Barrel files

Use `index.ts` barrels to define a **public surface**, not to flatten everything.

**Good**

```ts
// modules/editor/types/index.ts
export * from "./entity";
export * from "./settings";
```

**Avoid**

- Re-exporting the entire world from the feature root.
- Barrels that create circular dependencies.
- Deep imports that bypass a component's `index.tsx`.

---

## 6. Anatomy of a Feature Module

A feature module owns everything needed for one capability. The root is a composition
component, not a place for business logic.

```tsx
// modules/<feature>/index.tsx
export default function FeatureModule() {
  return (
    <FeatureStoreProvider>
      <FeatureDependencyProvider>
        <FeatureBootGate>
          <FeatureLayout />
        </FeatureBootGate>
      </FeatureDependencyProvider>
    </FeatureStoreProvider>
  );
}
```

### 6.1 Responsibilities of the feature root

1. **Compose providers** in dependency order.
2. **Render the shell layout** (header, navigation, main region, overlays).
3. **Mount lazily loaded overlays** (dialogs, drawers) that depend on store flags.
4. **Expose nothing else.** No data fetching, no business calculations, no handlers.

### 6.2 Provider order matters

```
Global providers (theme, tooltip, notifications, confirmation)
    └── Feature store provider          (state must exist first)
            └── Feature DI provider     (services need the store)
                    └── Boot gate       (loading needs services)
                            └── UI      (UI needs everything)
```

A provider may depend only on providers above it. This ordering is an architectural
contract, not an accident.

### 6.3 What belongs inside a module

| Artifact      | Purpose                                       |
| ------------- | --------------------------------------------- |
| `index.tsx`   | Composition root and public entry             |
| `store/`      | State shape + synchronous actions             |
| `contexts/`   | Store provider/consumer, DI provider/consumer |
| `services/`   | Use-case orchestration                        |
| `models/`     | Domain strategies and transformers            |
| `api/`        | Network endpoint wrappers                     |
| `components/` | UI and UI controllers                         |
| `constants/`  | Frozen enums, defaults, descriptor maps       |
| `types/`      | Domain and view-model types                   |
| `utils/`      | Pure feature helpers                          |

### 6.4 What must _not_ belong inside a module

- Cross-feature shared widgets (move to `common/`).
- Product-wide design tokens (move to `common/styles/`).
- Generic browser hooks (move to `common/hooks/`).
- Another feature's imports.
- Direct third-party persistence calls in components.

---

## 7. State Management Pattern

### 7.1 The model

Use an **external store created by a factory**, provided through React context. This gives
you:

- One store instance per provider mount (no accidental global singleton in tests).
- Reactive access from components via selectors.
- Non-reactive access from services and event handlers.
- Clean reset by remounting the provider.

```
Store factory ──▶ Store provider ──▶ Context value
                                        │
                        ┌───────────────┴────────────────┐
                        ▼                                ▼
              Reactive selector hook            Non-reactive handle hook
              (component subscriptions)         (services, callbacks, effects)
```

### 7.2 Store shape

Split state into three categories:

1. **Domain state** — entities owned by the feature (collections, maps, current document).
2. **Interaction state** — selection, active item, current step, open/closed overlays.
3. **Environment state** — load status, read-only mode, feature flags, errors.

```ts
export interface FeatureStore {
  // Domain
  entities: Entity[];
  entityById: Record<string, Entity>;
  addEntity: (input: EntityInput) => Entity;
  updateEntity: (id: string, next: Entity) => void;
  removeEntity: (id: string) => void;
  setEntities: (entities: Entity[]) => void;

  // Interaction
  selectedId: string;
  setSelectedId: (id: string) => void;
  isEditorOpen: boolean;
  setEditorOpen: (open: boolean) => void;

  // Environment
  isReadOnly: boolean;
  setReadOnly: (value: boolean) => void;
}
```

### 7.3 Store rules

- **Synchronous only.** The store mutates state; it does not fetch, persist, or emit
  events. Those belong in services.
- **Immutable updates.** Use spreads, `map`, `filter`, `reduce`. Never mutate arrays or
  objects in place.
- **Actions return useful values.** A create action should return the created entity so
  the caller can persist it.
- **Selectors stay narrow.** Components subscribe to the smallest slice they need.
- **Derived values are computed in hooks or selectors**, not stored.
- **No UI concepts in domain actions.** `addEntity` does not know about modals.
- **Separate UI state from persisted state.** Modal flags are not persisted; entities are.

### 7.4 Factory + provider skeleton

```tsx
// store/feature.store.ts
import { create } from "zustand";

export interface FeatureStore {
  /* … */
}

export const createFeatureStore = () =>
  create<FeatureStore>((set, get) => ({
    entities: [],
    addEntity: (input) => {
      const entity = { id: createId(), ...input };
      set((state) => ({ entities: [...state.entities, entity] }));
      return entity;
    },
    // …
  }));

export type FeatureStoreApi = ReturnType<typeof createFeatureStore>;
```

```tsx
// contexts/store.context.tsx
const StoreContext = createContext<FeatureStoreApi | null>(null);

export function StoreProvider({ children }: PropsWithChildren) {
  const store = useMemo(() => createFeatureStore(), []);
  return (
    <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
  );
}

/** Reactive: re-renders when the selected slice changes. */
export function useSelector<T>(selector: (state: FeatureStore) => T): T {
  const store = useContext(StoreContext);
  if (!store) throw new Error("useSelector must be used inside StoreProvider");
  return store(selector);
}

/** Non-reactive: stable handle for services, effects, and callbacks. */
export function useStoreHandle(): FeatureStoreApi {
  const store = useContext(StoreContext);
  if (!store)
    throw new Error("useStoreHandle must be used inside StoreProvider");
  return store;
}
```

### 7.5 Why both reactive and non-reactive access?

- Components need reactivity and should subscribe to minimal slices.
- Services and event callbacks must read or write the _latest_ state without causing the
  service to re-render or capture stale closures. They use `store.getState()` through the
  handle.
- Hooks that construct services need a stable handle, not a reactive value.

### 7.6 What does _not_ go in the store

- Server response caches that belong to a dedicated data-fetching layer, unless the
  feature deliberately treats them as domain state.
- Component-local UI toggles that only one component cares about (use `useState`).
- Form draft values that are not shared (local state; lift only when needed).
- Functions that perform I/O.

---

## 8. Dependency Injection / Composition Root

### 8.1 The goal

Components should not know how services are constructed. The feature should be able to
swap implementations (real vs. fake, local vs. remote) without editing UI code.

### 8.2 The pattern

A **feature-scoped DI context** holds a registry of service instances. The provider is the
single composition root.

```tsx
interface FeatureServices {
  entityService: EntityService;
  bootService: BootService;
  events: EventBus;
}

const ServicesContext = createContext<FeatureServices | null>(null);

export function useServices(): FeatureServices {
  const services = useContext(ServicesContext);
  if (!services)
    throw new Error("useServices must be used inside ServicesProvider");
  return services;
}

export function ServicesProvider({ children }: PropsWithChildren) {
  const store = useStoreHandle();

  // Infrastructure is created once per provider lifetime.
  const persistence = useMemo(() => new PersistenceAdapter(), []);
  const events = useMemo(() => new EventBus(), []);

  // Application services receive their dependencies explicitly.
  const entityService = useMemo(
    () => new EntityService(store, persistence, events),
    [store, persistence, events],
  );
  const bootService = useMemo(
    () => new BootService(store, persistence, entityService),
    [store, persistence, entityService],
  );

  const services = useMemo(
    () => ({ entityService, bootService, events }),
    [entityService, bootService, events],
  );

  return (
    <ServicesContext.Provider value={services}>
      {children}
    </ServicesContext.Provider>
  );
}
```

### 8.3 Rules

- **Construct once** with `useMemo` keyed on stable dependencies.
- **Inject explicitly** through constructors; avoid reading module-level singletons inside
  services.
- **Provide a guard hook** that throws when the provider is missing. Fail fast in
  development.
- **Do not pass the whole context object around.** Pass the specific service a consumer
  needs.
- **Keep the registry small.** If it grows without bound, split the feature.
- **Tests can mount the provider with fakes**, or instantiate services directly with a
  stub store.

### 8.4 Dependency graph

```
StoreProvider
    │  (store handle)
    ▼
ServicesProvider
    ├── PersistenceAdapter
    ├── EventBus
    ├── EntityService(store, persistence, events)
    └── BootService(store, persistence, entityService)

Components ──▶ useServices() ──▶ specific service
```

### 8.5 When _not_ to inject

- Pure utilities (`formatDate`, `cn`, `createId`) can be imported directly.
- Constants and types can be imported directly.
- A stateless helper that has no lifecycle does not need a service.

Injection is for **stateful collaborators with lifecycle or replaceable behavior**.

---

## 9. Service Layer Pattern

### 9.1 Responsibility

A service executes a **use case**. It coordinates:

1. Read current state.
2. Validate preconditions.
3. Apply a domain rule or model.
4. Update the store.
5. Mirror the change to persistence.
6. Emit a domain event.
7. Return a result or throw a normalized error.

### 9.2 Shape

```ts
export class EntityService {
  constructor(
    private store: StoreHandle,
    private persistence: PersistenceAdapter,
    private events: EventBus,
  ) {}

  async create(input: EntityInput): Promise<Entity> {
    const entity = this.store.getState().addEntity(input);

    if (!this.store.getState().isReadOnly) {
      await this.persistence.upsert(STORES.ENTITIES, entity);
    }

    this.events.emit(EVENTS.ENTITY_CREATED, entity);
    return entity;
  }

  async update(id: string, next: Entity): Promise<void> {
    this.store.getState().updateEntity(id, next);

    if (!this.store.getState().isReadOnly) {
      await this.persistence.upsert(STORES.ENTITIES, next);
    }

    this.events.emit(EVENTS.ENTITY_UPDATED, next);
  }

  async remove(id: string): Promise<void> {
    this.store.getState().removeEntity(id);

    if (!this.store.getState().isReadOnly) {
      await this.persistence.remove(STORES.ENTITIES, id);
    }

    this.events.emit(EVENTS.ENTITY_DELETED, id);
  }
}
```

### 9.3 Rules

- **One service per cohesive use-case family**, not one per entity and not one giant
  "manager".
- **Commands, not CRUD wrappers.** Name methods after intent: `publishWorkspace`,
  `importFile`, `duplicateEntity`. Not just `setX`.
- **No React.** No hooks, no JSX, no component state.
- **No hidden I/O in constructors.** Construction is cheap; work happens in methods.
- **Return created/modified entities** so callers can react without re-reading.
- **Propagate errors** with context; do not swallow them.
- **Respect read-only mode** at the service boundary, not in every component.
- **Emit events after the state is consistent.**
- **Fire-and-forget persistence is a decision, not an accident.** If the UI should not
  wait, document it; otherwise `await` and handle failure.

### 9.4 Service vs. model

| Service                                | Model                                              |
| -------------------------------------- | -------------------------------------------------- |
| Has dependencies (store, storage, API) | Depends only on types/data                         |
| Performs side effects                  | Pure transformation                                |
| Represents a use case                  | Represents domain knowledge                        |
| Can be async                           | Should be synchronous unless computationally async |
| Tested with fakes                      | Tested with plain inputs/outputs                   |

If a service grows a large amount of pure calculation, extract a model.

---

## 10. Domain Model Pattern

### 10.1 Responsibility

Models encapsulate domain computation. They answer questions like:

- Given this configuration, what should the renderer receive?
- Given these records, how are series/data points derived?
- What are the defaults for this variant?
- What constraints apply to this entity type?

They do **not** render, fetch, persist, or mutate global state.

### 10.2 Strategy-by-variant

When a domain has multiple variants that share a contract, use one model per variant
behind a common interface. Select the strategy from a discriminated value (a type tag).

```
          ┌─────────────────────┐
          │   BaseModel         │  shared dependencies + contract
          └─────────┬───────────┘
        ┌───────────┼───────────┬───────────┐
        ▼           ▼           ▼           ▼
  VariantAModel VariantBModel VariantCModel …
```

```ts
export abstract class BaseModel {
  constructor(protected store: StoreHandle) {}

  abstract build(input: ModelInput): RenderConfig;
}

export class VariantAModel extends BaseModel {
  build(input: ModelInput): RenderConfig {
    const records = this.store.getState().records;
    // pure domain transformation
    return {/* … */};
  }
}
```

### 10.3 Selection via registry, not switch sprawl

Prefer a map from type tag to factory over repeated `switch` statements in components.

```ts
export const MODEL_REGISTRY = {
  [ENTITY_TYPES.ALPHA]: (store: StoreHandle) => new AlphaModel(store),
  [ENTITY_TYPES.BETA]: (store: StoreHandle) => new BetaModel(store),
} as const;

export function createModel(type: EntityType, store: StoreHandle): BaseModel {
  return MODEL_REGISTRY[type](store);
}
```

A `switch` is acceptable for two or three variants while the code is small, but move to a
registry once the same switch appears in more than one place. The registry also gives you
an obvious insertion point for a new variant.

### 10.4 Rules

- **Read-only with respect to the store.** A model may read `store.getState()`; it must not
  call actions.
- **No framework imports.** No React, no UI library, no DOM.
- **Deterministic.** The same inputs and state produce the same output.
- **Explicit errors.** Throw a domain error with a clear message when a constraint is
  violated (e.g., incompatible columns, missing required field).
- **Small public API.** Expose the one or two methods the service/hook actually needs.
- **Keep rendering concerns out.** Return a plain configuration object, not JSX.

### 10.5 Model vs. utility

- A utility is a general-purpose function with no domain concept.
- A model owns a domain concept and may hold dependencies.
- If a "model" has no state and no dependencies, it can be a pure function in `utils/`.

---

## 11. Hook / Controller Pattern

### 11.1 Responsibility

A hook is the controller for a component or concern. It:

- Reads from the store with narrow selectors.
- Gets services from the DI context.
- Owns local UI state (drafts, open/closed, wizard step).
- Builds derived values with `useMemo`.
- Defines handlers with `useCallback`.
- Registers and cleans up effects.
- Returns a small, readable object of data and handlers.

The component becomes mostly declarative JSX.

### 11.2 Skeleton

```ts
export function useEntityEditor({ onClose }: { onClose: () => void }) {
  const entityService = useServices().entityService;
  const entity = useSelector((state) => state.entities.find(/* … */));

  const [draft, setDraft] = useState<Draft>(() => toDraft(entity));
  const [step, setStep] = useState(0);

  const canAdvance = useMemo(() => isDraftValid(draft), [draft]);

  const handleChange = useCallback((patch: Partial<Draft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleSave = useCallback(async () => {
    if (!canAdvance) return;
    await entityService.save(draft);
    onClose();
  }, [canAdvance, draft, entityService, onClose]);

  return { draft, step, setStep, canAdvance, handleChange, handleSave };
}
```

```tsx
export default function EntityEditor({ onClose }: Props) {
  const { draft, step, setStep, canAdvance, handleChange, handleSave } =
    useEntityEditor({ onClose });

  return (
    <EditorShell
      step={step}
      onStepChange={setStep}
      canAdvance={canAdvance}
      onSave={handleSave}
    >
      <EditorFields value={draft} onChange={handleChange} />
    </EditorShell>
  );
}
```

### 11.3 Rules

- **One hook per concern.** Split `useEditorData`, `useEditorSteps`, and
  `useEditorShortcuts` rather than building a 400-line hook.
- **Return named values**, not a positional tuple.
- **Handlers are stable** (`useCallback`) when passed to memoized children.
- **Derived data is memoized** (`useMemo`) only when it is expensive or referentially
  important.
- **Refs hold mutable instances** (chart handles, editor APIs, timers) that should not
  trigger renders.
- **Effects own their cleanup.** Every subscribe/interval/listener must be paired with an
  unsubscribe/clear/remove.
- **Avoid effects for derivable state.** If a value can be computed during render, do not
  put it in state + effect.
- **Generic hooks go to `common/hooks`.** Feature hooks stay near their component.
- **No hidden cross-feature dependency.** A hook imports from its own feature, common, or
  the public surface of another feature.

### 11.4 Hook categories

| Category                     | Location                                         | Example                            |
| ---------------------------- | ------------------------------------------------ | ---------------------------------- |
| Generic browser/utility hook | `common/hooks`                                   | persist to local storage, debounce |
| Feature orchestration hook   | `modules/<feature>/components/<component>/hooks` | wizard flow                        |
| Data + service hook          | same                                             | load/import/export                 |
| Adapter hook                 | `contexts/`                                      | store selector, DI access          |
| Presentational-local hook    | same component folder                            | toggle, expansion                  |

### 11.5 Effect discipline

```ts
useEffect(() => {
  const unsubscribe = events.subscribe(EVENT, handler);
  return unsubscribe;
}, [events, handler]);
```

- Always list real dependencies.
- Keep effect bodies about synchronization, not business workflows.
- If an effect triggers a chain of state updates, move the chain into a service or hook
  handler instead.
- Async effects should guard against unmount/cancellation when relevant.

---

## 12. Component Composition Patterns

### 12.1 Layers of components

```
Feature Shell        (layout + providers + overlays)
    └── Sections     (large regions: header, sidebar, canvas, wizard steps)
            └── Components (feature widgets)
                    └── UI Primitives (button, input, dialog…)
```

### 12.2 Shell component

The shell owns layout and composition only.

```tsx
export default function FeatureShell() {
  return (
    <div className="app-layout">
      <FeatureHeader />
      <div className="app-body">
        <FeatureSidebar />
        <FeatureCanvas />
      </div>
      <EditorOverlay />
      <ImportOverlay />
    </div>
  );
}
```

### 12.3 Lazy overlay pattern

Overlays (dialogs, drawers, command palettes) should mount only when open. This gives
code splitting and avoids hidden work.

```tsx
const EditorDialog = lazy(() => import("./modal"));

export default function EditorOverlay() {
  const isOpen = useSelector((state) => state.isEditorOpen);
  const setOpen = useSelector((state) => state.setEditorOpen);

  return (
    <Suspense fallback={null}>
      {isOpen && <EditorDialog onClose={() => setOpen(false)} />}
    </Suspense>
  );
}
```

**Why**

- The overlay's code is not downloaded until needed.
- Closed overlays do not run effects, subscriptions, or heavy calculations.
- Open/closed state stays in the store, so any part of the feature can open it.

### 12.4 Section composition

Large screens should be composed from named sections with explicit props. Avoid a single
monolithic component with dozens of booleans.

```tsx
<Wizard>
  <WizardTabs current={step} onChange={setStep} canVisit={canVisit} />
  {step === STEPS.TYPE && <TypeSection onSelect={handleType} />}
  {step === STEPS.DATA && (
    <DataSection traces={traces} onChange={handleTrace} />
  )}
  {step === STEPS.STYLE && (
    <StyleSection settings={settings} onChange={handleStyle} />
  )}
  <WizardFooter onBack={back} onNext={next} canAdvance={canAdvance} />
</Wizard>
```

### 12.5 Presentational leaf components

Leaf components receive data and callbacks. They do not reach into services.

```tsx
type Props = {
  title: string;
  active: boolean;
  onSelect: () => void;
};

export default function ListItem({ title, active, onSelect }: Props) {
  return (
    <button onClick={onSelect} data-active={active}>
      {title}
    </button>
  );
}
```

### 12.6 Container vs. presentational split

- **Container**: has hooks, reads store, calls services, prepares props.
- **Presentational**: renders props, emits callbacks, no service imports.
- Small features can combine both; split when the component exceeds a screen or when the
  presentational part is reused.

### 12.7 Config-driven UI

When a settings panel is generated from a schema, separate the **descriptor** from the
**renderer**.

```
descriptor: { id, label, inputType, placeholder, constraints }
     │
     ▼
renderer registry: { text: TextField, number: NumberField, switch: SwitchField, … }
     │
     ▼
<SettingRow> for each descriptor
```

Benefits:

- Adding a setting is a data change, not a new component.
- All inputs share layout and accessibility behavior.
- The same descriptor can drive validation, defaults, and rendering.

```ts
type InputDescriptor = {
  id: string;
  label: string;
  inputType: "text" | "number" | "select" | "switch" | "slider" | "color";
  placeholder?: string;
  options?: { label: string; value: string }[];
  inputProps?: Record<string, unknown>;
};
```

### 12.8 Memoization

- Wrap pure, frequently re-rendered leaves in `memo`.
- Set `displayName` on memoized/forwarded components.
- Memoize large JSX lists with `useMemo` when the inputs are stable.
- Do **not** memoize everything by default. Measure or reason about render cost.
- Keep callback props stable with `useCallback`; otherwise `memo` is defeated.

### 12.9 Composition over prop drilling

- If a prop passes through three unrelated components, use a component-local context or a
  compound component.
- If a value is feature-wide, it belongs in the store or a feature context.
- If a value is only for one subtree, keep it local.

### 12.10 Error boundaries

Wrap independent, failure-prone widgets so one broken widget does not blank the app.

```tsx
<ErrorBoundary fallback={<WidgetError />}>
  <ExpensiveWidget />
</ErrorBoundary>
```

- Boundary at the **widget** level for partial failure.
- Boundary at the **route/screen** level for page-level failure.
- Provide a reset action when recovery is plausible.
- Log the error and error info.

---

## 13. Constants, Configuration, and Types

### 13.1 Constants

Use **frozen objects** and `as const` for enumerations, maps, and keys.

```ts
export const ENTITY_TYPES = Object.freeze({
  ALPHA: "alpha",
  BETA: "beta",
} as const);

export type EntityType = (typeof ENTITY_TYPES)[keyof typeof ENTITY_TYPES];
```

For maps keyed by a discriminator, type the map explicitly so missing entries are caught:

```ts
export const DEFAULTS_BY_TYPE: Record<EntityType, EntityDefaults> = {
  [ENTITY_TYPES.ALPHA]: {/* … */},
  [ENTITY_TYPES.BETA]: {/* … */},
};
```

### 13.2 Categories of constants

| Kind              | Example                   | Notes                            |
| ----------------- | ------------------------- | -------------------------------- |
| Type tags         | `ENTITY_TYPES`            | Single source for discriminators |
| Option keys       | `SETTING_KEYS`            | Used by defaults and descriptors |
| Defaults          | `DEFAULT_ENTITY`          | Plain data, no UI                |
| Input descriptors | `SETTING_INPUTS`          | Drives generated forms           |
| Constraints       | `REQUIRED_FIELDS_BY_TYPE` | Validation rules                 |
| Event names       | `EVENTS`                  | Namespaced strings               |
| Storage keys      | `STORES`, `LOCAL_KEYS`    | Avoid string duplication         |
| Layout constants  | `DEFAULT_PANEL_SIZE`      | Framework-agnostic values        |

Keep **defaults** separate from **input descriptors**. Defaults are domain values;
descriptors are presentation metadata. Combining them couples the domain to the UI.

### 13.3 Global configuration

`common/config` holds only infrastructure-level values:

- Storage/database names
- API base URLs or keys derived from environment
- Feature flags
- App-wide limits

Feature behavior belongs in the feature's `constants/`.

### 13.4 Type composition

Build types in layers so variants stay consistent.

```ts
// Base contract
export type BaseConfig<TSettings = object> = {
  type: EntityType;
  settings: BaseSettings & TSettings;
};

// Variant contract
export type AlphaSettings = {/* alpha-only */};
export type AlphaConfig = BaseConfig<AlphaSettings>;

// Union for consumers
export type AnyConfig = AlphaConfig | BetaConfig | GammaConfig;
```

**Guidelines**

- Use **discriminated unions** for variant behavior.
- Derive literal types from constants instead of duplicating string unions.
- Keep types close to the feature that owns them.
- Export a single `types/index.ts` surface for the module.
- Prefer `type` aliases for object shapes and unions; use `interface` for extendable
  public contracts if that matches team style.
- Avoid `any` at boundaries. Use `unknown` + narrowing.
- Model entity identity explicitly (`id: string`).
- Separate **domain types** from **view props** and **transport types** when they diverge.

### 13.5 Type layers

| Layer       | Example                  | Purpose                             |
| ----------- | ------------------------ | ----------------------------------- |
| Domain      | `Entity`, `EntityConfig` | Business shape                      |
| Persistence | `StoredEntity`           | Adds storage metadata (`updatedAt`) |
| Transport   | `EntityResponseDto`      | API shape                           |
| View        | `EntityCardProps`        | Component contract                  |

Do not force one type to serve all four; map explicitly at the boundary.

---

## 14. API and Infrastructure Adapters

### 14.1 HTTP wrapper

Wrap the HTTP library once. Normalize errors and base configuration in one place.

```ts
class HttpClient {
  private client = createHttpClient({ baseURL: env.API_URL });

  async get<T>(url: string, config?: RequestConfig): Promise<ApiEnvelope<T>> {
    try {
      return await this.client.get(url, config);
    } catch (error) {
      throw normalizeHttpError(error);
    }
  }

  async post<T>(
    url: string,
    body: unknown,
    config?: RequestConfig,
  ): Promise<ApiEnvelope<T>> {
    try {
      return await this.client.post(url, body, config);
    } catch (error) {
      throw normalizeHttpError(error);
    }
  }
}

export const http = new HttpClient();
```

**Rules**

- Components never import the HTTP library.
- Services call typed API functions or the wrapper, not raw endpoints scattered around.
- Normalize errors to a single `Error` shape with a useful message.
- Keep the envelope shape (`{ data: T }`) consistent.
- Support progress callbacks when uploads/downloads need UI feedback.
- Do not leak library-specific error types into the domain.

### 14.2 API module

Thin, typed functions that describe endpoints.

```ts
export async function fetchEntities(): Promise<EntityDto[]> {
  const response = await http.get<EntityDto[]>("/entities");
  return response.data.data;
}

export async function createEntity(payload: EntityInput): Promise<EntityDto> {
  const response = await http.post<EntityDto>("/entities", payload);
  return response.data.data;
}
```

**Rules**

- One function per endpoint/operation.
- No React, no store, no UI state.
- Return domain-friendly data, not raw HTTP responses.
- Build query strings with the platform's URL utilities.

### 14.3 Persistence adapter

Wrap IndexedDB/localStorage/SQLite/File System behind one adapter.

```ts
class PersistenceAdapter {
  private ready: Promise<void>;

  constructor() {
    this.ready = this.initialize();
  }

  private initialize(): Promise<void> {
    /* open database, create stores */
  }

  async upsert(store: string, value: StoredValue): Promise<void> {
    await this.ready;
    /* … */
  }

  async get(store: string, key: string): Promise<StoredValue | null> {
    /* … */
  }
  async getAll(store: string): Promise<StoredValue[]> {
    /* … */
  }
  async remove(store: string, key: string): Promise<void> {
    /* … */
  }
  async clear(store: string): Promise<void> {
    /* … */
  }
}
```

**Rules**

- **Initialization is a promise.** Every method awaits readiness, so callers do not race
  the connection.
- The adapter knows storage schemas, not domain rules.
- Services decide _when_ to persist; the adapter decides _how_.
- Version the schema and plan migrations from day one.
- Handle quota/blocked/version-change errors deliberately.

### 14.4 Event bus

A tiny publish/subscribe adapter for cross-cutting notifications.

```ts
class EventBus {
  private emitter = new Emitter();

  emit(event: string, payload?: unknown): void {
    /* … */
  }
  subscribe(event: string, handler: (payload?: unknown) => void): () => void {
    this.emitter.on(event, handler);
    return () => this.emitter.off(event, handler);
  }
}
```

Returning an unsubscribe function makes effect cleanup obvious and prevents leaks.

### 14.5 Retry helper

Retry is infrastructure policy. Keep it generic.

```ts
export async function retry<T>(
  operation: () => Promise<T>,
  attempts = 3,
  delayMs = 1000,
): Promise<T> {
  // attempt loop with delay and a typed final error
}
```

Use it for transient network/storage failures, not for validation errors.

---

## 15. Event-Driven Cross-Cutting Updates

### 15.1 When to use events

Events are for **fan-out** and **decoupling**, not for primary state.

Good uses:

- Notify independent widgets that underlying data changed.
- Trigger exports or background commands from a menu.
- Bridge a service action to listeners that cannot be wired through props.

Bad uses:

- Replacing store state.
- Sending a value from parent to child (use props/context).
- Making control flow hard to trace.

### 15.2 Event naming

Use `domain:action` or `domain_action` consistently.

```ts
export const EVENTS = {
  ENTITY_CREATED: "entity:created",
  ENTITY_UPDATED: "entity:updated",
  ENTITY_DELETED: "entity:deleted",
  EXPORT_REQUESTED: "export:requested",
} as const;
```

### 15.3 Subscription lifecycle

```ts
useEffect(() => {
  const unsubscribe = events.subscribe(EVENTS.ENTITY_UPDATED, handler);
  return unsubscribe;
}, [events, handler]);
```

- Subscribe in an effect, never during render.
- Always return cleanup.
- Keep handlers stable or include them in dependencies.
- Prefer one subscription per concern over a catch-all handler.

### 15.4 Events carry minimal payloads

Send an id or a changed entity, not the whole store. Let listeners read current state if
they need more, so they do not act on stale snapshots.

---

## 16. Persistence and Local-First Behavior

### 16.1 The contract

```
In-memory store  =  source of truth for the current session
Persistence      =  durable mirror used to rehydrate the store
```

Never let the persistence layer become a second source of truth that components read
directly.

### 16.2 Write path

```
Service command
   ├── update store (immediate UI)
   ├── write to persistence (durable)
   └── emit event (fan-out)
```

Decide explicitly whether persistence is:

- **awaited** — the operation fails if durability fails; show an error.
- **optimistic** — UI updates immediately; persistence failure is reported separately.

Document the choice for each use case.

### 16.3 Read path

```
Boot
 ├── read persisted records
 ├── validate/sanitize/migrate
 ├── write into store
 └── mark ready
```

Hydration belongs in a **boot service**, not in components. Components only see the
loaded store after the gate opens.

### 16.4 Read-only / shared mode

When the app can open a shared or externally owned document, set a read-only flag in the
store. Services check it before writing.

```ts
if (!this.store.getState().isReadOnly) {
  await this.persistence.upsert(/* … */);
}
```

The UI may also disable controls, but the **service is the enforcement point**.

### 16.5 Data versioning

Store a schema version with persisted data. On boot:

1. Read version.
2. If older, run migrations.
3. If newer, refuse or warn.
4. Write back the migrated shape.

Plan this before the first production release; retrofitting migrations is expensive.

### 16.6 Size and quotas

- Measure payload size before writing large blobs.
- Prefer storing normalized entities rather than duplicated snapshots.
- Handle quota-exceeded errors with a clear user message.
- Offer an explicit "clear local data" action.

---

## 17. Bootstrapping and Application Lifecycle

### 17.1 Bootstrap sequence

```
index.html
   └── main.tsx
         └── <App />
               ├── global providers
               └── <FeatureRoot />
                     ├── store provider
                     ├── DI provider
                     ├── boot gate
                     │     └── load → progress → ready
                     └── feature UI + overlays
```

### 17.2 Boot gate pattern

The gate owns loading state and only renders children when ready.

```tsx
export function BootGate({ children }: PropsWithChildren) {
  const bootService = useServices().bootService;
  const [progress, setProgress] = useState(0);
  const [label, setLabel] = useState("Loading…");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    bootService
      .boot({ onProgress: setProgress, onLabel: setLabel })
      .catch((error) => toast.error(error.message))
      .finally(() => active && setReady(true));
    return () => {
      active = false;
    };
  }, [bootService]);

  return ready ? (
    children
  ) : (
    <LoadingOverlay progress={progress} label={label} />
  );
}
```

**Rules**

- Boot logic lives in a service; the gate only renders.
- Report meaningful progress and labels.
- Always transition to ready, even after an error, so the user is not stuck.
- Guard against state updates after unmount.
- Boot is idempotent; a second mount should not duplicate work.

### 17.3 Boot strategies

A boot service can select a strategy based on the URL, a saved session, or a feature flag:

```
if (sharedDocumentId) → loadSharedDocument()
else                  → loadLocalDocument()
```

Each strategy should converge on the same post-condition: the store is hydrated and the
read-only flag is set correctly. Keep strategy-specific branches inside the boot service.

### 17.4 Provider order (repeat)

```
Theme / Tooltip / Notifications / Confirmation   (global, stateless-ish)
  └── Feature Store                              (state)
        └── Feature DI                           (services need state)
              └── Boot Gate                      (needs services)
                    └── Feature UI               (needs everything)
```

A provider must not depend on a provider below it. If it does, the order is wrong.

---

## 18. Error Handling

### 18.1 Layers of defense

| Layer    | Mechanism                           | Purpose                        |
| -------- | ----------------------------------- | ------------------------------ |
| HTTP/API | Normalized errors                   | Consistent messages and shapes |
| Service  | Throw / return typed failure        | Stop invalid operations        |
| Hook     | try/catch around async commands     | Surface to the user            |
| UI       | Toasts, inline errors, empty states | Recover gracefully             |
| Boundary | Error boundary                      | Contain render failures        |

### 18.2 Error boundary rules

- Place boundaries around independent widgets and around route/screen content.
- Provide a fallback that explains what failed and offers a reset.
- Log the error and component stack.
- Do not use a boundary as a substitute for handling expected errors; use it for
  unexpected render failures.

### 18.3 Async command handling

```ts
const handleSave = useCallback(
  async () => {
    try {
      await entityService.save(draft);
      toast.success("Saved");
      onClose();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Something went wrong",
      );
    }
  },
  [/* deps */],
);
```

- Never leave a rejected promise unhandled.
- Prefer user-facing messages over raw stack traces.
- Log technical detail for developers.
- Keep the UI usable after failure (do not leave a permanent spinner).

### 18.4 Typed domain errors

Create small error classes for meaningful failures (retry exhaustion, validation,
incompatible data). They carry a message and can be distinguished by callers.

```ts
export class DomainError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "DomainError";
    Object.setPrototypeOf(this, DomainError.prototype);
  }
}
```

### 18.5 Loading states

Model loading explicitly:

```ts
type AsyncState = {
  status: "idle" | "loading" | "success" | "error";
  error: string | null;
  progress?: number;
};
```

Avoid multiple booleans (`isLoading`, `isDone`, `hasError`) that can contradict each other.

---

## 19. Styling and Theming

### 19.1 Design tokens first

Define a single set of semantic tokens as CSS variables:

```css
:root {
  --background: …;
  --foreground: …;
  --primary: …;
  --primary-foreground: …;
  --muted: …;
  --destructive: …;
  --border: …;
  --radius: …;
}

.dark {
  --background: …;
  --foreground: …;
  /* … */
}
```

Then expose them to the utility framework:

```css
@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-primary: var(--primary);
  /* … */
}
```

**Rules**

- Components use semantic tokens (`bg-background`, `text-foreground`), not raw colors.
- Brand colors are defined once.
- Variants (dark/light) change variable values, not component classes.
- Spacing, radii, and typography also come from tokens where practical.

### 19.2 Theme switching

A theme provider:

1. Reads the saved preference (or system default).
2. Applies a class/data attribute to the root element.
3. Persists the preference.
4. Exposes `theme` and `setTheme` through a guarded hook.

```tsx
useEffect(() => {
  document.documentElement.classList.remove("light", "dark");
  document.documentElement.classList.add(theme);
  localStorage.setItem("theme", theme);
}, [theme]);
```

### 19.3 Utility-first styling

- Use utility classes for layout and spacing.
- Extract repeated visual patterns into components, not long class strings.
- Provide a `cn(...)` helper that merges conditional classes safely.
- Keep conditional class logic readable:

```tsx
className={cn(
  "base classes",
  isActive && "active classes",
  isDisabled && "disabled classes"
)}
```

### 19.4 UI primitives vs. feature components

| Layer              | Location                       | Rules                                     |
| ------------------ | ------------------------------ | ----------------------------------------- |
| Primitives         | `common/components/ui`         | No domain knowledge, fully reusable       |
| Generic composites | `common/components/*`          | Domain-agnostic (error boundary, overlay) |
| Feature components | `modules/<feature>/components` | Domain-aware, use primitives              |

Never put feature-specific copy or business rules in `ui/`.

### 19.5 Accessibility defaults

- Use semantic elements (`button`, `nav`, `main`, `header`).
- Label every input.
- Provide keyboard reachability and focus styles.
- Use the primitive library's accessible dialogs/menus rather than custom ones.
- Hide decorative icons from assistive tech.
- Ensure contrast through tokens.

---

## 20. Naming and File Conventions

### 20.1 Files

| Kind             | Convention                       | Example                    |
| ---------------- | -------------------------------- | -------------------------- |
| Component folder | kebab-case                       | `entity-editor/`           |
| Component entry  | `index.tsx`                      | `entity-editor/index.tsx`  |
| Hook             | `use-<concern>.ts`               | `use-entity-editor.ts`     |
| Store            | `<feature>.store.ts`             | `editor.store.ts`          |
| Context          | `<concern>.context.tsx`          | `store.context.tsx`        |
| Service          | kebab-case folder + `index.ts`   | `entity-service/index.ts`  |
| Model            | kebab-case folder + `index.ts`   | `alpha-model/index.ts`     |
| Constants        | `index.ts` or `<topic>.ts`       | `events.ts`, `defaults.ts` |
| Types            | `<topic>.ts` + `index.ts` barrel | `entity.ts`                |
| Utility          | kebab-case                       | `format-date.ts`           |
| API              | `index.ts`                       | `api/index.ts`             |

### 20.2 Identifiers

| Kind             | Convention                      | Example                    |
| ---------------- | ------------------------------- | -------------------------- |
| Component        | PascalCase                      | `EntityEditor`             |
| Hook             | camelCase with `use`            | `useEntityEditor`          |
| Service class    | PascalCase, noun                | `EntityService`            |
| Model class      | PascalCase, noun                | `AlphaModel`               |
| Store factory    | `create<Feature>Store`          | `createEditorStore`        |
| Store type       | `<Feature>Store`                | `EditorStore`              |
| Constants object | SCREAMING_SNAKE                 | `ENTITY_TYPES`             |
| Event name       | `domain:action`                 | `entity:created`           |
| Boolean          | `is` / `has` / `can` / `should` | `isReadOnly`, `canAdvance` |
| Handler          | `handle<Event>`                 | `handleSave`, `handleDrop` |
| Callback prop    | `on<Event>`                     | `onSelect`, `onClose`      |
| Derived value    | descriptive noun                | `visibleEntities`          |
| Async state      | `status`, `error`, `progress`   | `status: "loading"`        |

### 20.3 Import conventions

- Use a path alias (`@/`) for cross-folder imports.
- Use relative imports within a component folder.
- Import from a module's public entry, not its internals.
- Order imports by group with a blank line: framework → third-party → feature services/models
  → feature components/hooks → constants/types/utils.
- Keep type-only imports explicit (`import type`).

### 20.4 Commenting

- Comment **why**, not what. The code says what.
- Document non-obvious constraints, ordering requirements, and side effects.
- Use JSDoc on service/model public methods that encode a rule.
- Delete stale commented-out code; version control remembers it.

---

## 21. Testing Strategy

### 21.1 Test pyramid for this architecture

```
        ┌─────────────────────┐
        │  E2E / smoke (few)  │
        ├─────────────────────┤
        │ Component + hook    │
        ├─────────────────────┤
        │ Service tests       │
        ├─────────────────────┤
        │ Model + util tests  │  ← most numerous, fastest
        └─────────────────────┘
```

### 21.2 What to test where

| Layer          | Strategy                                                                    |
| -------------- | --------------------------------------------------------------------------- |
| Pure utils     | Direct input/output tests                                                   |
| Models         | Feed store snapshots + configs; assert generated output                     |
| Services       | Stub store, fake persistence, fake event bus; assert call order and effects |
| Hooks          | Render with providers; assert returned values and state transitions         |
| Components     | Render with providers; assert accessible roles and user interactions        |
| Boot           | Simulate stored data / shared URL; assert final store state                 |
| Error boundary | Throw in a child; assert fallback and reset                                 |

### 21.3 Test doubles

- Use an in-memory store factory rather than mocking the store library.
- Use a fake persistence adapter that records writes.
- Use a real event bus (it is tiny) or a recording fake.
- Avoid mocking modules; inject fakes through constructors/providers.

### 21.4 High-value cases

- Adding, updating, deleting an entity updates both store and persistence.
- Read-only mode prevents writes.
- Boot hydrates the store and sets the read-only flag.
- A variant registry returns the right model for each type.
- Invalid configurations produce clear errors.
- Derived selectors do not mutate state.

---

## 22. End-to-End Data Flow

### 22.1 Creating an entity

```
User clicks "Create"
        │
        ▼
Component calls handler from hook
        │
        ▼
Hook gathers local draft + validates
        │
        ▼
Hook calls EntityService.create(draft)
        │
        ├── store.addEntity(draft) ──▶ immutable update ──▶ re-render
        ├── persistence.upsert(entity) ──▶ durable mirror
        └── events.emit("entity:created", entity)
                    │
                    ▼
        Other widgets subscribed to the event refresh
```

### 22.2 Editing existing data

```
User edits field
        │
        ▼
Local draft state updates (no global write per keystroke)
        │
        ▼
Debounced handler → EntityService.update
        │
        ├── store.updateEntity
        ├── persistence.upsert
        └── events.emit("entity:updated")
                    │
                    ▼
        Models recompute derived output on next read/render
```

### 22.3 Boot

```
Mount
  └── BootService.boot()
        ├── persistence.getAll(ENTITIES)
        ├── validate + migrate
        ├── store.setEntities(...)
        ├── store.setReadOnly(...)
        └── progress → ready
              └── BootGate renders children
```

### 22.4 Read/write ownership summary

| Concern                     | Owner                                    |
| --------------------------- | ---------------------------------------- |
| Current in-memory values    | Store                                    |
| Durable copy                | Persistence adapter (called by services) |
| Use-case rules              | Services                                 |
| Pure domain computation     | Models                                   |
| UI state                    | Hooks / local component state            |
| Cross-cutting notifications | Event bus                                |
| Transport                   | HTTP wrapper + API functions             |

---

## 23. Extension Recipes

### 23.1 Add a new feature module

1. Create `modules/<feature>/` with the standard subfolders.
2. Define domain types in `types/`.
3. Define constants/defaults in `constants/`.
4. Create the store factory in `store/`.
5. Add `contexts/` for store and DI.
6. Add the boot service and application services.
7. Add domain models.
8. Build the shell, sections, and components.
9. Compose providers in `modules/<feature>/index.tsx`.
10. Mount the module from the app shell.
11. Add tests for models, services, and critical flows.

### 23.2 Add a new variant/type

1. Add the tag to the type-tag constant.
2. Extend the union type.
3. Add defaults to the defaults map.
4. Add an input-descriptor entry if it has settings.
5. Add constraints to the constraints map.
6. Implement a model (or a pure strategy) for the variant.
7. Register it in the model registry.
8. Add a UI option/selector entry.
9. Add tests for the model and defaults.

No component should need a new `switch` case if the registry is in place.

### 23.3 Add a new setting/input

1. Add the key to the option-keys constant.
2. Add the default value.
3. Add a descriptor (`id`, `label`, `inputType`, constraints).
4. Append the descriptor to the right input list.
5. Consume it in the model/service.
6. Verify the generic renderer handles the input type.

### 23.4 Add a new persisted collection

1. Add the store name to the storage constant.
2. Create the object store during initialization/upgrade.
3. Define the stored type (domain + metadata).
4. Add read/write calls in the relevant service.
5. Add hydration in the boot service.
6. Add a migration if the schema changes later.

### 23.5 Add a new backend operation

1. Add a typed function in `api/`.
2. Normalize/validate the response.
3. Call it from a service.
4. Update the store and emit an event.
5. Handle loading/error/progress in the hook.
6. Add tests with a fake HTTP layer.

### 23.6 Add a global provider

1. Decide whether it is truly global or feature-scoped.
2. Implement it in `common/providers/`.
3. Export a guarded consumer hook.
4. Add it to the app shell in the correct order.
5. Document any ordering dependency.

### 23.7 Add a cross-cutting event

1. Add the name to `EVENTS`.
2. Emit it from the service after state is consistent.
3. Subscribe in the consuming hook with cleanup.
4. Keep the payload minimal.
5. Add a test that the event fires.

---

## 24. Guardrails and Anti-Patterns

### 24.1 Architecture smells

| Smell                  | Symptom                                          | Fix                                               |
| ---------------------- | ------------------------------------------------ | ------------------------------------------------- |
| God component          | 500+ line component with fetching, state, layout | Extract hooks, sections, services                 |
| Service in component   | `new Service()` inside JSX                       | Inject via provider                               |
| Store doing I/O        | `fetch` inside a store action                    | Move to a service                                 |
| Model mutating state   | Model calls store actions                        | Return a result; let the service write            |
| UI in common           | Feature copy in `common/components`              | Move to feature                                   |
| Cross-feature reach-in | Importing another feature's internals            | Move shared code to common or expose a public API |
| Duplicated switch      | Same variant switch in many files                | Registry + map                                    |
| Boolean soup           | Many contradictory flags                         | Explicit status union                             |
| Stale closure          | Handler reads old state                          | Use store handle or correct deps                  |
| Leaking listener       | No cleanup in effect                             | Return unsubscribe                                |
| Prop drilling          | Same prop through 4 levels                       | Context or compound component                     |
| Hidden singleton       | Module-level mutable instance                    | Create in provider/composition root               |
| Raw color classes      | Hard-coded hex everywhere                        | Semantic tokens                                   |
| Type duplication       | String unions repeated by hand                   | Derive from constants                             |
| Any at boundaries      | `any` in API/service signatures                  | `unknown` + narrow                                |
| Double source of truth | Reading persistence directly in UI               | Store is the read source                          |

### 24.2 Common mistakes

- **Putting modal open state in local component state** when multiple places need to open
  it. Put shared overlay flags in the store.
- **Persisting every keystroke.** Keep a local draft; persist on save/debounce.
- **Fetching in `useEffect` inside a leaf component.** Move to a service and a feature
  hook.
- **Using events as a state bus.** Use the store for state; events for notification.
- **Deriving state in an effect.** Compute during render instead.
- **Memoizing everything.** Measure; memoize leaves and expensive computations.
- **Creating a new service on every render.** Use `useMemo` in the provider.
- **Storing services in React state.** Use `useRef`/`useMemo`; they are not render data.
- **Silently swallowing errors.** Surface them and log them.
- **Letting `common/` grow a domain.** If it mentions a feature noun, move it.
- **Adding a variant by editing every component.** Add data + a registry entry.

### 24.3 Review questions

When reviewing a change, ask:

1. Which layer is this code in, and does it belong there?
2. Does any dependency point the wrong way?
3. Is there one source of truth for this value?
4. Can this be a data entry instead of a conditional?
5. Are effects cleaned up?
6. Are errors surfaced?
7. Is the public surface minimal?
8. Would deleting this feature require touching unrelated folders?
9. Is the store free of I/O?
10. Is the model free of UI?

---

## 25. Porting Checklist for a New Project

### 25.1 Foundation

- [ ] TypeScript strict mode enabled.
- [ ] Path alias configured (`@/` → `src/`).
- [ ] Linting and formatting configured.
- [ ] Global styles + semantic design tokens created.
- [ ] Utility helper `cn(...)` added.
- [ ] UI primitive set installed (buttons, dialogs, inputs, etc.).
- [ ] Error boundary implemented.
- [ ] Notification/toast system installed.
- [ ] Theme provider implemented.
- [ ] Confirmation provider implemented.

### 25.2 Architecture skeleton

- [ ] `common/` folders created.
- [ ] `modules/` folder created.
- [ ] Feature folder template documented.
- [ ] Store factory + provider pattern implemented once as a reference.
- [ ] Reactive selector hook + non-reactive handle hook implemented.
- [ ] DI provider pattern implemented once as a reference.
- [ ] HTTP wrapper with normalized errors implemented.
- [ ] Persistence adapter with init promise implemented (if needed).
- [ ] Event bus implemented.
- [ ] Retry helper implemented.
- [ ] Boot gate + boot service pattern implemented.
- [ ] Lazy overlay pattern demonstrated.

### 25.3 First feature

- [ ] Domain types defined.
- [ ] Type tags as frozen constants.
- [ ] Defaults and input descriptors separated.
- [ ] Store slice + actions implemented.
- [ ] Service commands implemented (validate → store → persist → event).
- [ ] Models/strategies implemented behind a registry.
- [ ] Hooks own orchestration; components stay declarative.
- [ ] Public entry composed of providers + shell.
- [ ] Tests for models, services, and one critical flow.

### 25.4 Before scaling

- [ ] Read-only/shared mode decision documented.
- [ ] Persistence schema versioned.
- [ ] Migration strategy documented.
- [ ] Error and loading conventions documented.
- [ ] Naming and folder conventions added to contributor docs.
- [ ] Architecture review checklist adopted.

---

## 26. Where Does This Code Belong?

Use this table as a quick decision tool.

| You are writing…                       | Put it in…                      | Because…                     |
| -------------------------------------- | ------------------------------- | ---------------------------- |
| A button, dialog, or input             | `common/components/ui`          | Reusable primitive           |
| A generic loading/error widget         | `common/components`             | Not domain-specific          |
| A reusable browser hook                | `common/hooks`                  | No domain knowledge          |
| A date/id/class-name helper            | `common/utils`                  | Pure and generic             |
| A global theme/confirm provider        | `common/providers`              | Cross-cutting concern        |
| An API endpoint function               | `modules/<f>/api`               | Transport adapter            |
| A use case (“save”, “share”, “import”) | `modules/<f>/services`          | Orchestration + side effects |
| A domain calculation                   | `modules/<f>/models`            | Pure domain logic            |
| State and synchronous mutations        | `modules/<f>/store`             | Single source of truth       |
| Provider/consumer for store or DI      | `modules/<f>/contexts`          | Feature wiring               |
| An entity/type definition              | `modules/<f>/types`             | Domain shape                 |
| A type tag, default, or descriptor     | `modules/<f>/constants`         | Configuration                |
| UI only one feature uses               | `modules/<f>/components`        | Feature-bound                |
| A component-specific controller        | `.../components/<c>/hooks`      | Local orchestration          |
| A large region or wizard step          | `.../components/<c>/sections`   | Composition                  |
| A small private child                  | `.../components/<c>/components` | Local reuse                  |
| A feature-specific pure helper         | `modules/<f>/utils`             | Domain-aware helper          |

**Three tie-breakers**

1. **Reusability:** Would a different feature use it unchanged? If yes → `common/`.
2. **Side effects:** Does it talk to the outside world? If yes → infrastructure/service.
3. **Renderability:** Does it return JSX? If yes → component; otherwise → hook/service/model/util.

---

## 27. Glossary

| Term                     | Meaning                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| **Feature module**       | A self-contained business capability with its own UI, state, services, and domain logic. |
| **Composition root**     | The single place where concrete dependencies are constructed and wired.                  |
| **Store**                | The in-memory source of truth for feature state; synchronous and observable.             |
| **Reactive access**      | Reading state through a selector that subscribes the component to changes.               |
| **Non-reactive access**  | Reading/writing the latest state through a stable store handle without subscribing.      |
| **Service**              | An application-layer object that executes a use case and coordinates side effects.       |
| **Model**                | A domain-layer object that performs pure computation over domain data.                   |
| **Adapter**              | Infrastructure wrapper that hides a third-party library behind a project-owned API.      |
| **Descriptor**           | Data that describes how to render or validate a field/setting.                           |
| **Registry**             | A map from a discriminator to a factory/implementation, replacing long switches.         |
| **Dependency injection** | Supplying dependencies from outside rather than constructing/importing them inside.      |
| **Boot gate**            | A component that waits for hydration and renders children only when ready.               |
| **Domain event**         | A named notification emitted after a meaningful state change.                            |
| **Discriminated union**  | A union of types distinguished by a shared literal field (e.g., `type`).                 |
| **Read-only mode**       | A mode where services refuse to persist writes (shared/external documents).              |
| **Local-first**          | The app treats local state/storage as primary and syncs externally as needed.            |
| **Optimistic update**    | Updating UI before durable persistence has succeeded.                                    |
| **Hydration**            | Loading persisted data and writing it into the in-memory store on boot.                  |
| **Public surface**       | The exported entry point of a module or component folder.                                |

---

## Appendix A: One-Page Summary

```
FOLDERS
  common/   → shared, domain-free (ui, hooks, utils, providers, config, styles)
  modules/  → one folder per business capability
  feature/  → index.tsx, api, components, constants, contexts, models,
              services, store, types, utils

LAYERS
  Component → Hook → Service → { Store, Persistence, Event Bus, API }
  Model     ← used by Service/Hook, pure, read-only, no UI
  Store     → synchronous state only, no I/O

RULES
  • Feature-first, not type-first.
  • One public entry per module/component folder.
  • Dependencies point inward/downward.
  • No service construction inside components.
  • No I/O inside the store.
  • No store mutation inside models.
  • No JSX outside components/providers.
  • Configuration over conditionals; registries over switch sprawl.
  • Persistence mirrors the store; it is not a second source of truth.
  • Events are for fan-out, not state.
  • Every subscription cleans up.
  • Every async command handles errors.
  • Common never knows a feature name.

BOOT
  entry → global providers → feature store → feature DI → boot gate → UI

DATA FLOW
  event → hook handler → service command → store update → re-render
                                       ├→ persistence mirror
                                       └→ domain event
```

---

_End of playbook._
