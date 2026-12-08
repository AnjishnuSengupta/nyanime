# NyAnime — Architecture

> Last updated: December 2026 · v4.0.0 ("Light Table" Next.js 16 + Cloudflare Workers Edition)

## Overview

NyAnime v4 consolidates the legacy v3.1.0 split architecture (React 18/Vite 7 SPA + Express 5 `server.js`) into a unified **Next.js 16 App Router** application built for both Node.js self-hosting and **Cloudflare Workers** via `@opennextjs/cloudflare`.

The design system ("Light Table") draws directly from traditional 2D cel animation workflows: translucent frosted acetates, calibration crosshairs, peg-hole carousel indicators, `Archivo` + `Zen Kaku Gothic New` typography, dark/light paper modes (`#0D1014` / `#F1EFE9`), and non-intrusive registration blue (`#5B8CFF` / `#2F63E8`).

```
┌──────────────────────────────────────────────────────────────────────┐
│                           USER BROWSER                               │
│                                                                      │
│   Next.js 16 Client Components (Motion, GSAP ScrollTrigger, Lenis)   │
│     ├─ Catalog / Schedule / Watch / Profile / Command Palette        │
│     ├─ HLS.js Player ──▶ /stream?url=...&h=...  (same-origin proxy) │
│     ├─ PosterCard     ──▶ /api/media?url=...    (fallback CDN proxy) │
│     ├─ ShieldNoticeModal (recovers from adblock/filter stalls)       │
│     └─ Firebase Web SDK (Auth + Firestore real-time sync & comments) │
└──────────────────────────────────────────────────────────────────────┘
                   │                             │
                   ▼                             ▼
┌────────────────────────────────────┐  ┌─────────────────────────────┐
│ Next.js Server / Cloudflare Worker │  │ Upstream Providers & CDNs   │
│ ├─ RSC SSR + SWR AniList/Jikan Cache  │  HLS/MP4 CDNs, AniList,     │
│ ├─ Custom DNS (1.1.1.1 / 8.8.8.8)  │  │  Jikan, jimaku.cc,          │
│ ├─ Tier 1 Providers (concurrent)   │  │  Zoko/Shiro/HiAnime/        │
│ │   zokoanime, shiro, hianime,     │─▶│  Shonen/AnimeHeaven/VidSrc  │
│ │   shonen, animeheaven            │  └─────────────────────────────┘
│ ├─ Tier 2 Embed Fallback (vidsrc)  │
│ ├─ /stream HLS/M3U8 Rewriter Proxy │
│ ├─ /api/media Artwork Proxy        │
│ ├─ SSRF & DNS-Rebinding Guard      │
│ └─ Firebase Admin (/api/cli/*)     │
└────────────────────────────────────┘
```

---

## Migration from v3.1.0 to v4.0.0

| Layer | Legacy v3.1.0 (`nyanime`) | Current v4.0.0 (`nyanimev2`) |
|:------|:--------------------------|:-----------------------------|
| **Runtime & Build** | Vite 7 SPA + Express 5 (`server.js`) + `pnpm` | Next.js 16 App Router (Turbopack) + `npm` + `@opennextjs/cloudflare` |
| **Design System** | Glassmorphic dark-violet theme (`#a855f7`) | **Light Table** cel aesthetic (`#0D1014` / `#F1EFE9`, `#5B8CFF` blueline, `Archivo` font) |
| **Home Experience** | Standard hero banner + grid rows | **3D CelStackSpotlight** (`--px/--py/--explode/--drop`), peg controls, **15s closed-palm twitching finger cue**, **30s auto-scroll** half-way into `"On the table this week"` schedule |
| **DNS & Proxy** | Express DoH helper + Render backend required | Unified **`lib/streaming/net.ts`** (`1.1.1.1` / `8.8.8.8` DoH/DNS + HTTP keep-alive + Workers `fetch` fallback), **`/stream`**, **`/api/media`**, and **`/aniwatch`** right inside Next.js |
| **SEO & Security** | Static `public/robots.txt`, `public/sitemap.xml`, `public/_headers` | Dynamic **`app/robots.ts`** + **`app/sitemap.ts`**, `og-image.png`, `next.config.mjs` COOP (`same-origin-allow-popups`) + security headers + `public/_headers` |
| **Cloudflare Config** | `wrangler.toml` Pages Functions (`functions/*.ts`) | Full-stack **`wrangler.jsonc`** (`compatibility_date: 2026-12-08`, `nodejs_compat`, `WORKER_SELF_REFERENCE`, Smart Placement, Observability logs & traces) |

---

## Cloudflare Workers & Deployment Optimization

NyAnime v4 ships ready for Cloudflare Workers (`@opennextjs/cloudflare`) as well as standard Node.js hosting:

| Artifact | Purpose |
|:---------|:--------|
| `wrangler.jsonc` | Configures Worker `nyanime-v2` (`.open-next/worker.js`), static `ASSETS`, `WORKER_SELF_REFERENCE`, `nodejs_compat`, `placement.mode = "smart"`, and `observability` logs + traces |
| `open-next.config.ts` | Configures `@opennextjs/cloudflare` with `staticAssetsIncrementalCache` (`cdn-cgi/_next_cache`) so pre-rendered routes serve directly from Worker assets |
| `scripts/build-pages-proxy.mjs` | Generates `.pages-dist/_worker.js` for the `nyanime-v2` Cloudflare Pages project (`www.nyanime.qd.je`), forwarding requests over the `NYANIME_WORKER` Service Binding to `nyanime-v2` Worker |
| `public/_headers` | Edge caching for immutable `/_next/static/*` assets, `/og-image.png`, icons, no-cache `/sw.js`, and security headers (`COOP: same-origin-allow-popups`, `X-Frame-Options: DENY`) |
| `next.config.mjs` | Initializes OpenNext Cloudflare dev bindings (`initOpenNextCloudflareForDev()` in dev), sets `output: 'standalone'`, keeps `images: { unoptimized: true }`, optimizes package imports (`lucide-react`, `motion`, `gsap`), and marks `firebase-admin` as external |
| `lib/streaming/net.ts` & `providers/http.ts` | Uses Node `http`/`https` + `1.1.1.1`/`8.8.8.8` DNS on Node.js, and routes through SSRF-validated native `fetch` inside Cloudflare Workerd isolates |

---

## Key Architecture Modules

### 1. Catalog & Metadata Layer (`lib/anilist.ts`, `lib/metadata-fallback.ts`, `app/api/browse/*`)
- **Primary Metadata:** AniList GraphQL with in-memory SWR cache (fresh & stale TTLs, deduplicated in-flight promises, `1.1.1.1` DNS routing via `providerFetch`).
- **Edge Fallback (Cloudflare Workers):** Because `graphql.anilist.co` blocks Cloudflare Workers subrequests (`403`), `lib/anilist.ts` caches a short WAF-bypass flag per isolate and seamlessly delegates dynamic catalog, search, details, and episode lookups to `lib/metadata-fallback.ts` (**Kitsu API `?include=categories,mappings` + AniZip `api.ani.zip/mappings`**), while static `/` and `/schedule` pages serve from `staticAssetsIncrementalCache`.
- **Image Delivery:** Direct CDN URLs (`unoptimized: true`) for instant first paint; `PosterCard` switches cleanly to `/api/media?url=...` if an image fails on the client network.

### 2. Tiered Stream Resolution (`lib/streaming/`)
1. **API Routes:**
   - `GET /api/anime/[anilistId]/playback` (and `/aniwatch`)
   - `GET /api/anime/[anilistId]/episodes`
   - `GET /api/anime/[anilistId]/next-episode` & `POST /api/anime/next-episode-batch`
   - `GET /api/subtitles` (`jimaku.cc`)
   - `GET /api/health`
2. **Tier 1 (Concurrent Direct Extractors):** `zokoanime.ts`, `shiro.ts`, `hianime.ts`, `shonen.ts`, `animeheaven.ts` scored by `match.ts` (fuzzy title, season, year, episode accuracy).
3. **Tier 2 (Embed Fallback):** `vidsrc.ts` + instant client `MegaPlay` fallback.
4. **Same-Origin Proxy (`app/stream/route.ts`):**
   - Decodes upstream headers (`h` base64 JSON), injects realistic browser/CDN headers, rotates referers on `400`/`403`, rewrites M3U8 playlists + keys + segment URLs recursively through `/stream`, and strips bot-triggering headers.
   - Protected by `lib/streaming/ssrf-guard.ts` against private IPv4/IPv6 ranges, cloud IMDS endpoints, and DNS-rebinding attacks.

### 3. Home Spotlight & Scroll Cue (`components/home/`)
- **`CelStackSpotlight`:** Renders multi-plane 3D artwork (`--px`, `--py`, `--explode`, `--drop`), cel registration crosshairs, peg-hole dot navigation, and keyboard/touch swipe gestures.
- **`ScrollPalmCue`:** If a visitor remains idle at the top Spotlight (`scrollY <= 40`) for **15 seconds**, reveals an animated Light Table closed-palm fist with a twitching blueline index finger inviting them to scroll. Waiting **30 seconds** without scrolling automatically glides via Lenis (`lenisRef`) or smooth scroll to reveal half of the `#airing-title` weekly schedule section (`"On the table this week"`). Any user scroll, wheel, touch, or key input cancels timers cleanly.

### 4. Watch Player (`components/watch/player-shell.tsx`)
- Lazy-loads `hls.js` on demand so initial home/browse bundles remain lightweight.
- **Skip Intro / Skip Outro:** Validates `{ start, end }` bounds (`end > start + 5` with sensible fallback), honors the user's `playback.skipIntro` setting, renders at `z-30` above the bottom chrome with `pointer-events-none` on the gradient overlay and stopped event propagation so clicks reliably seek `video.currentTime` past the intro.
- Includes speed selector (`0.5x–2x`), HLS quality levels, subtitle styling/track switcher, lights-off theater backdrop, 10s next-episode ring, and touch gestures.

### 5. Authentication, Persistence & NY-CLI Sync
- **Client Store (`lib/user-store.ts`):** Local-first reactive store synced asynchronously via `components/shell/firebase-sync.tsx` (`lib/firebase-auth.ts`, `lib/firebase-comments.ts`). Lazy-loads Firebase SDK only when needed or configured.
- **CLI Endpoints:** `/api/cli/sync-watch` and `/api/cli/history` verify Firebase ID tokens via `firebase-admin` (`lib/firebase-admin.ts`), while `/cli-login` bridges terminal sign-ins.
- **Security Rules:** `firestore.rules` and `firestore.indexes.json` mirror v3 protections (`users/{uid}` owner-only access, validated comment creation & ±1 like updates).

---

## Directory Structure

```
nyanimev2/
├── app/
│   ├── layout.tsx                   # Fonts, OG metadata, ShieldNotice, NetworkStatus, Sync
│   ├── page.tsx                     # Home Spotlight + Continue Watching + Schedule + Discover
│   ├── robots.ts / sitemap.ts       # Dynamic SEO routes
│   ├── watch/[id]/[ep]/page.tsx     # Theater watch page & episode drawer
│   ├── anime/[id]/page.tsx          # Details, characters, relations, comments
│   ├── browse/ / schedule/ / genres/
│   ├── profile/ / settings/ / signin/ / signup/ / forgot-password/ / reset-password/ / cli-login/
│   ├── stream/route.ts              # Same-origin M3U8 & media stream proxy
│   ├── aniwatch/route.ts            # Legacy alias for streaming resolution
│   └── api/
│       ├── anime/[anilistId]/       # playback, episodes, next-episode
│       ├── browse/ / media/ / subtitles/ / health/
│       └── cli/                     # sync-watch, history
├── components/
│   ├── home/                        # CelStackSpotlight, ScrollPalmCue, AiringSheet, GenreCylinder
│   ├── watch/                       # PlayerShell, CommentsSection
│   ├── shell/                       # Header, BottomDock, CommandPalette, ShieldNotice, SmoothScroll
│   └── ui/                          # PosterCard (with /api/media fallback), SectionHeading
├── lib/
│   ├── streaming/                   # net.ts, ssrf-guard.ts, match.ts, shield.ts, providers/*
│   ├── anilist.ts / jikan.ts        # Metadata fetchers + SWR cache
│   ├── firebase*.ts                 # Lazy Auth, Firestore sync, Admin SDK
│   └── user-store.ts                # Hybrid local + cloud store
├── public/                          # Light Table icons, og-image.png, manifest, sw.js, _headers
├── wrangler.jsonc                   # Cloudflare Workers config (nodejs_compat + traces)
├── open-next.config.ts              # @opennextjs/cloudflare adapter config
├── next.config.mjs                  # OpenNext dev init, security/cache headers, unoptimized images
├── firestore.rules                  # Firestore security rules
├── firestore.indexes.json           # Firestore composite indexes
├── README.md                        # Project overview & setup
└── ARCHITECTURE.md                  # System architecture (this file)
```
