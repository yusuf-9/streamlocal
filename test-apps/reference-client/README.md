# Meetrix client

The Meetrix client is the browser application for creating and joining rooms and taking part in meetings. It is built with React and Vite and communicates with the Meetrix server for room operations and realtime signaling.

## Meeting flow

Participants can create a room or join with a room ID or invite link. Before joining the call, the client requests camera and microphone access. During a meeting, participants can manage their audio/video, share a screen, view other feeds, chat, raise a hand, and send reactions.

Meetrix uses Janus as a Selective Forwarding Unit (SFU): the client publishes its media feed to Janus and subscribes to other participants' feeds. Signaling and room state are coordinated by the Meetrix server.

## Structure

- `src/App.jsx` — landing page and room entry
- `src/modules/room/` — room setup, pre-join flow, call view, and controls
- `src/modules/room/components/video-chat/` — participant video feed and grid
- `src/modules/room/services/RoomManager.js` — WebSocket signaling and WebRTC/SFU session flow
- `src/store/` — shared client state
- `src/lib/rtcstats-*` — WebRTC statistics collection and processing helpers
- `../../packages/shared/` — shared API and WebSocket validation schemas

## Configuration

Copy `apps/client/.env.example` to `apps/client/.env` for local development:

```bash
cp apps/client/.env.example apps/client/.env
```

Set `VITE_API_URL` to the server API base (for example, `http://localhost:3000/api`) and `VITE_WS_URL` to the server origin (for example, `http://localhost:3000`). In production, same-origin defaults can be used when the client is served by the application server. Vite environment values are embedded at build time.

## Commands

Run from the repository root:

```bash
pnpm --filter client dev
pnpm --filter client build
pnpm --filter client preview
pnpm --filter client lint
```

The development server normally runs at [http://localhost:5173](http://localhost:5173). The production build is written to `apps/server/public/client` and is served by the Meetrix server.

## Main dependencies

React 19, Vite 7, Tailwind CSS 4, Zustand, Lucide React, and the shared `@meetrix/shared` package. Package dependencies are listed in `package.json`.
