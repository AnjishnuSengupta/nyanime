# Free No-Card Relay Setup Guide

NyAnime distributes HLS streaming and API traffic across multiple origins automatically via `NEXT_PUBLIC_RELAY_POOL` (comma-separated HTTPS origins). All options below work **without a credit card**.

## Option 1: Deno Deploy (Recommended No-Card Relay)

1. Sign in at https://dash.deno.com with GitHub (no card required).
2. Create a new Playground or Git-linked project using [scripts/deno-relay.ts](../scripts/deno-relay.ts).
3. Copy the deployed HTTPS URL (e.g. `https://my-nyanime-relay.deno.dev`).
4. Verify:
   - `GET https://<your-url>/health` → `{"ok":true,"runtime":"deno-relay"}`
   - `GET https://<your-url>/stream?probe=1` → HTTP `204`

## Option 2: Serv00 / Node.js 20+ Host

1. Upload [scripts/relay-server.mjs](../scripts/relay-server.mjs) (zero dependencies).
2. Run:
   ```bash
   PORT=8787 node scripts/relay-server.mjs
   ```
3. Expose via HTTPS and verify `/health` returns HTTP `200`.

## Option 3: Connect Relays to NyAnime

Add your relay URL(s) to the Vercel environment variable `NEXT_PUBLIC_RELAY_POOL` and redeploy:

```text
NEXT_PUBLIC_RELAY_POOL=https://relay-1.deno.dev,https://relay-2.example.com
```

NyAnime automatically places healthy `NEXT_PUBLIC_RELAY_POOL` origins ahead of Vercel, Render, and Cloudflare Edge, and marks any failing/rate-limited origin unhealthy in the client cooldown table with zero UI exposure.
