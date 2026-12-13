# M0 shell dependencies

## Context

The accepted foundation prerenders four public pages and renders the room shell in the browser. The approved coding guidelines require declarative routing, semantic styling and component interaction tests. M0 acceptance and the public URLs remain unchanged.

## Decision

- Use React Router in declarative mode with a static router during prerendering and a browser router on the client. Keep route metadata independent of React so the Worker can use it.
- Build Tailwind utilities with the Vite plugin. Keep the existing responsive CSS and theme tokens. Adapt the [shadcn/ui button](https://ui.shadcn.com/r/styles/new-york-v4/button.json) to its native secondary case with clsx, tailwind-merge and Lucide icons.
- Use React Testing Library with its DOM peer and jsdom under Vitest for component interactions. Keep Playwright for real browser behaviour.
- Declare Node 22.19 through 22.x or 24 and later to match the current toolchain. Keep the known working Node version in .nvmrc.

## Alternatives and consequences

Handwritten path matching duplicated routing knowledge. A data router would introduce unused loading and mutation features. A full component registry would add unused variants and dependencies. Browser-only tests made it harder to isolate failed storage writes and subscription cleanup.

The client bundle now includes routing, class merging and the selected icons. Tailwind compilation and DOM simulation remain development dependencies. Use the committed lockfile with npm ci and verify hydration, direct navigation, storage fallback and room indexing when upgrading these dependencies.
