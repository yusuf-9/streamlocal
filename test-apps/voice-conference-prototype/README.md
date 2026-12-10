# Streamlocal Voice Prototype

Voice-only browser rooms using Cloudflare Workers, one Durable Object per room, Realtime SFU, and Realtime TURN. This is a separate prototype; it does not use `cloudflare-starter` or R2.

## Configure Cloudflare

1. In the Cloudflare dashboard, create a Realtime SFU app and save its App ID and App Secret.
2. Create a Realtime TURN key and save its key ID and secret. The secret is used as a Bearer token to mint short-lived ICE credentials.
3. Copy `.dev.vars.example` to `.dev.vars` and fill in those four values. `.dev.vars` is ignored by git.

```sh
cp .dev.vars.example .dev.vars
npm install
npm run dev
```

Open the Wrangler local URL, usually `http://localhost:8787`. Create a room, allow microphone access, and share the invite URL with another browser or device. Local Worker and Durable Object code runs under Wrangler; audio and TURN relay use Cloudflare's managed Realtime services.

## Deploy

Set the same values as Worker secrets, then deploy:

```sh
npx wrangler secret put REALTIME_SFU_APP_ID
npx wrangler secret put REALTIME_SFU_APP_SECRET
npx wrangler secret put REALTIME_TURN_KEY_ID
npx wrangler secret put REALTIME_TURN_KEY_SECRET
npm run deploy
```

## Prototype scope

- No login: possession of the room URL grants access. Do not use this for private or sensitive calls.
- One microphone track per participant; remote participant audio is played by the browser. Rooms are capped at 8 participants because this first version creates a separate receive session for each remote speaker.
- Room presence and signaling use a hibernatable Durable Object WebSocket. The room's participant metadata is stored in Durable Object storage.
- SFU app credentials never go to the browser. TURN credentials are short-lived.
- R2 and call recording are not included.
