# M0 foundation layout and cutover

Approved 2026-12-14.

## Context

The prototype is a single package with a React client in `src/` and Worker code in `worker/`. It uses the SQLite-backed Room namespace with an incompatible JSON record schema. Its browser and server share a legacy protocol used by every room feature.

## Decision

Keep the two source roots and the existing Room class. Shared contracts and pure utilities live in `src/shared/`. ESLint enforces client, shared and Worker import boundaries. Test entry points can compose both runtimes without placing test handlers in production.

Use Cloudflare's Vitest plugin with Vitest 4 for local workerd tests and Playwright for browser isolation and route checks. Keep one lockfile.

Stage a foundation-only cutover on the local branch. Initialize the versioned normalized schema for new rooms. Reject legacy storage without mutating it. Public admission and room events are wired in M1. The later milestones own chat, voice, upload and playback transport and UI.

## Alternatives and consequences

Moving both source trees would churn imports, build configuration and feature history. Wiring the prototype through temporary compatibility adapters would retain two protocol and storage models or require feature implementation during M0. The shell can be reviewed locally while the earlier revision remains available for prototype reference.

Before deploying to an environment holding legacy data, establish whether rooms or outstanding writes exist and plan a verified drain or a separately approved migration. Local test fixtures use disposable storage.
