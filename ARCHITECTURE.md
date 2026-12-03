# NyAnime — Architecture

> Last updated: December 2026 · v3.1.0

## Overview

NyAnime is a self-hosted anime streaming frontend backed by a **tiered multi-provider stream resolver**. The Express backend runs 5 Tier 1 direct providers (`zokoanime`, `shiro`, `hianime`, `shonen`, `animeheaven`) concurrently and falls back to Tier 2 (`vidsrc`, alongside the client-side MegaPlay embed) when needed. The frontend is a React SPA; video playback is routed through a same-origin stream proxy to handle CORS and CDN token validation.

```
┌─────────────────────────────────────────────────────────────────┐
│                        USER BROWSER                             │
│                                                                 │
│   React SPA ──API──▶  /api/browse/*  /api/anime/:id/playback    │
│          │             └─ Tiered provider resolution (server)   │
│   HLS.js ──HLS──▶  /stream?url=...        (same-origin proxy)  │
│                                                                 │
│   Firebase Auth + Firestore (user data, watch history, likes)  │
└─────────────────────────────────────────────────────────────────┘
                 │                       │
                 ▼                       ▼
┌──────────────────────────┐   ┌──────────────────────┐
│   server.js (Render)     │   │   CDN endpoints       │
│   ├─ Tier-1 providers    │   │   (HLS / MP4 segs)    │
│   │   zokoanime / shiro  │   │                       │
│   │   hianime / shonen   │──▶│   Proxied via         │
│   │   animeheaven        │   │   /stream endpoint    │
│   ├─ Tier-2 provider     │   └──────────────────────┘
│   │   vidsrc             │
│   ├─ /stream HLS proxy   │
│   ├─ Firebase Admin SDK  │
│   └─ ny-cli sync API     │
└──────────────────────────┘
```

---

## Deployment

| Platform | Role | Config |
|----------|------|--------|
| **Render** (primary) | Express server: static files + provider API + stream proxy + Firebase Admin | `server.js`, `render.yaml` |
| **Cloudflare Pages** (recommended alt) | Static frontend (`www.nyanime.qd.je`) + Pages Functions | `functions/aniwatch.ts`, `functions/stream.ts`, `wrangler.toml` |
| **Vercel** (alternative) | Static hosting + serverless functions | `api/aniwatch.ts`, `api/stream.ts`, `vercel.json` |
| **Netlify** (alternative) | Static hosting + serverless functions | `netlify/functions/`, `netlify.toml` |
| **Vite dev server** | Local development with proxy | `vite.config.ts` proxy rules |

### Key Environment Variables

| Variable | Used On | Purpose |
|----------|---------|---------|
| `VITE_FIREBASE_API_KEY` | Frontend | Firebase project API key |
| `VITE_FIREBASE_AUTH_DOMAIN` | Frontend | Firebase auth domain |
| `VITE_FIREBASE_PROJECT_ID` | Frontend | Firebase project ID |
| `VITE_FIREBASE_APP_ID` | Frontend | Firebase app ID |
| `VITE_API_URL` | Frontend (CF/Vercel) | Backend URL (e.g. `https://nyanime-5nwv.onrender.com`) |
| `VITE_STREAM_PROXY_URL` | Frontend (CF/Vercel) | Same as `VITE_API_URL` |
| `FIREBASE_SERVICE_ACCOUNT` | Server (`server.js`) | Firebase Admin JSON (stringified) |
| `JIMAKU_API_TOKEN` | Server | jimaku.cc subtitle API token |
| `RENDER_STREAM_PROXY` | Cloudflare/Vercel Functions | Render backend URL for stream proxying |
| `VITE_YOUTUBE_API_KEY` | Frontend | YouTube Data API v3 (trailers, optional) |

---

## Key Components

### 1. Express Server (`server.js`)

Runs on Render. Responsibilities:

- **Static file serving** — serves the Vite-built `dist/` folder
- **`/api/browse/*` endpoints** — SWR-cached anime categories, search, details, and recommendations via Jikan + AniList fallback
- **`/api/anime/:anilistId/playback` & `/aniwatch`** — calls the tiered provider resolver, returns ranked stream URLs + subtitles
- **`/api/anime/:anilistId/episodes`, `/api/subtitles`** — episode metadata & jimaku.cc subtitle tracks
- **`/stream` proxy** — proxies M3U8 playlists and video segments; rewrites M3U8 so all segment requests also route through the proxy
- **Firebase Admin** — CLI sync (`/api/cli/sync-watch`, `/api/cli/history`), server-side user data
- **ny-cli integration** — authentication via Firebase ID token; writes to the same `users/{uid}.history` Firestore field the web app uses

### 2. Tiered Provider System (`server/providers/`)

The core of stream resolution. `server/providers/index.js` runs Tier 1 providers concurrently and falls back to Tier 2 if fewer than 2 Tier 1 streams resolve:

| Provider | File | Type | Notes |
|----------|------|------|-------|
| **ZokoAnime** | `zokoanime.js` | Tier 1 HLS | Direct scrape (Sub & Dub) |
| **Shiro** (anv.to) | `shiro.js` | Tier 1 HLS | Direct scrape (Sub & Dub) |
| **HiAnime.at** | `hianime.js` | Tier 1 HLS | Ported from ny-cli (Sub & Dub) |
| **Shonen.to** | `shonen.js` | Tier 1 HLS | Direct scrape (Sub) |
| **AnimeHeaven** | `animeheaven.js` | Tier 1 MP4 | Direct MP4 links (Sub) |
| **VidSrc** | `vidsrc.js` | Tier 2 Embed | iframe embed, ported from ny-cli |

Supporting modules:
- **`http.js`** — SSRF-safe DoH-based HTTP helper with XOR/DeanEdwards JS decoders for obfuscated sources
- **`match.js`** — fuzzy title/season/year/episode scoring engine used by all providers
- **`index.js`** — provider orchestrator; runs Tier 1 concurrently, falls back to Tier 2 on unanimous failure

### 3. SSRF Guard (`server/utils/ssrfGuard.js`)

All outbound HTTP requests from providers pass through `ssrfGuard.js` before dispatch:

- Blocks requests to private IP ranges (RFC 1918, loopback, link-local)
- Blocks cloud IMDS endpoints (169.254.169.254, fd00:ec2::254, etc.)
- Sanitizes request headers (strips `x-forwarded-for`, `x-real-ip` injection)
- DNS-rebinding protection via post-resolution IP validation

### 4. Stream Proxy (`/stream` endpoint)

Uses **Node.js `http`/`https` modules directly** (not `fetch`/`undici`) to avoid automatic `Sec-Fetch-*` headers that CDN WAFs flag as bot traffic.

Flow for an M3U8 request:
```
Browser → /stream?url=<cdn_m3u8>&h=<base64_headers>
  → server.js builds browser-like headers
  → proxyRequest() via http/https.request() (via ssrfGuard)
  → If 200: read M3U8 text, rewrite segment URLs → /stream
  → Return rewritten M3U8 to browser
  → HLS.js fetches each segment via /stream?url=<segment_url>
  → Video plays with adaptive quality
```

CDN resilience:
- **Referer rotation** — tries multiple referer values on 400/403
- **Delayed retry** — waits 3s then 5s with alternate User-Agent before giving up
- **HTML detection** — catches CDN error pages served with 200 OK and retries

### 5. Frontend Service Layer (`src/services/`)

| File | Purpose |
|------|---------|
| `aniwatchApiService.ts` | Unified API client: search, anime info, episodes, stream sources. `SimpleCache` with TTL; AbortSignal forwarding |
| `firebaseAuthService.ts` | Firebase Auth wrapper (email/password + Google OAuth). Manages `users/{uid}` in Firestore |
| `commentService.ts` | Firestore comment CRUD + real-time `onSnapshot` listeners. `toggleLike` using `arrayUnion`/`arrayRemove` |
| `animeService.ts` | Jikan API wrapper for anime metadata |
| `animeDataService.ts` | Supplementary Firestore read operations |
| `streamProxyService.ts` | Builds same-origin `/stream?url=...&h=...` proxy URLs |
| `animeAvatarService.ts` | Anime avatar helper (`nekos.life` API + local preset fallback) |
| `characterService.ts` | Anime character data via Jikan |

### 6. AnimePlayer (`src/components/AnimePlayer.tsx`)

Orchestrates episode loading:

- **AbortController per episode** — previous in-flight source fetch is aborted immediately on episode change via `abortRef`
- **Stale source clearing** — `setSources([])` on episode change prevents playing old sources while new ones load
- **Source re-fetch** — if `VideoPlayer` reports all proxy attempts failed (`onSourcesFailed`), AnimePlayer re-fetches with cache-busting (up to 2 retries)

### 7. VideoPlayer (`src/components/VideoPlayer.tsx`)

HLS.js player with multi-phase error recovery:

| Phase | Mechanism |
|-------|-----------|
| **1 — Delayed retry** | On `manifestLoadError`, waits 5s then 10s, calls `startLoad()` (CDN rate limits are time-based) |
| **2 — Direct CDN** | Bypasses proxy, tries raw CDN URL (usually fails CORS, worth attempting) |
| **3 — Source re-fetch** | Calls `onSourcesFailed()` → AnimePlayer re-extracts with fresh CDN tokens |
| **4 — Embed fallback** | Renders MegaPlay / VidSrc embed iframe as last resort |

Additional features: skip intro/outro buttons, subtitle rendering + language selection, episode navigation, resume playback, `fragParsingError` early exit.

### 8. Firebase / Firestore

#### Rules (`firestore.rules`)

- **`/users/{userId}`** — read/write only by the owning user (`request.auth.uid == userId`). Firebase Admin SDK in `server.js` bypasses rules.
- **`/comments/{animeId}/items/{commentId}`** — public read; authenticated create (validates `userId`, `username`, `text` length 1–2000, `likes` empty on create); delete by own author; update **only** allows toggling `likes` by exactly ±1 of the caller's own UID.

#### Schema

```
users/{uid}
  id:        string         # equals uid
  username:  string
  email:     string
  avatar:    string | null  # MAL CDN URL
  createdAt: timestamp | string
  watchlist: array<{animeId: number, addedAt: timestamp}>
  history:   array<{animeId: number, episodeId: number, progress: number, timestamp: number, lastWatched: timestamp, animeSlug?: string, animeTitle?: string}>
  favorites: array<{animeId: number, addedAt: timestamp}>

comments/{animeId}/items/{commentId}
  userId:          string    # creator's uid
  username:        string
  avatar:          string | null
  text:            string    # 1–2000 chars
  createdAt:       timestamp
  likes:           array<string>   # uids who liked
  parentCommentId: string | null   # null = top-level, string = reply
```

#### Indexes (`firestore.indexes.json`)

| Collection | Fields | Scope |
|------------|--------|-------|
| `items` | `parentCommentId ASC`, `createdAt DESC` | COLLECTION |
| `items` | `parentCommentId ASC`, `createdAt ASC` | COLLECTION |

---

## Rapid Episode Change Handling

Rapidly clicking episodes was causing API failures (stale responses, concurrent extractors). **Solution — three-layer cancellation:**

| Layer | Mechanism |
|-------|-----------|
| **AnimePlayer** (React) | `AbortController` ref — previous fetch aborted, `setSources([])` on episode change |
| **aniwatchApiService** (fetch) | External `AbortSignal` forwarded to internal controller; `AbortError` re-thrown, not swallowed |
| **server.js** (Express) | `req.socket.destroyed` check at start of each provider loop — stops processing when client disconnects |

---

## Data Flow

### Watching an Episode
```
User clicks episode
  → VideoPage renders AnimePlayer with animeId + episodeId
  → AnimePlayer → GET /api/anime/:anilistId/playback?episode=...&audio=...
  → server.js → server/providers/index.js (tiered resolver)
      Tier 1: zokoanime / shiro / hianime / shonen / animeheaven (concurrent)
      Tier 2 (if <2 Tier 1 streams): vidsrc
  → Returns {sources, tracks}
  → VideoPlayer builds proxy URL: /stream?url=<m3u8>&h=<base64_headers>
  → HLS.js loads proxied M3U8, segments also proxied
  → Video plays
```

### Authentication & Sync
```
SignIn/SignUp → firebaseAuthService → Firebase Auth (email/password, Google)
  → Firestore users/{uid}: watchlist, history, favorites, avatar
  → ny-cli sync: POST /api/cli/sync-watch (Bearer token) → same history field
  → Real-time sync across devices via onSnapshot listeners
```

### Comments
```
User posts comment → commentService.addComment() → Firestore create (rules validate)
User likes comment → commentService.toggleLike() → Firestore update (rules enforce ±1 own uid only)
Page loads → subscribeToComments(animeId) → onSnapshot real-time listener
```

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 18, TypeScript, Vite 7 |
| UI | Tailwind CSS, shadcn/ui (Radix primitives) |
| Video | HLS.js (adaptive streaming) |
| State | TanStack Query (data fetching/caching) |
| Routing | React Router 7 |
| Auth | Firebase Auth 12 (email + Google OAuth) |
| Database | Cloud Firestore (comments, user data, history) |
| Server | Express 5, Node.js ≥22 |
| Security | Helmet CSP, SSRF guard, rate limiting, error sanitization |
| Hosting | Render (primary), Cloudflare Pages / Vercel / Netlify (alternative) |

---

## File Structure

```
nyanime/
├── server.js                    # Express server (Render deployment)
├── vite.config.ts               # Vite config + dev proxy
├── firestore.rules              # Firestore security rules (deployed via CLI)
├── firestore.indexes.json       # Firestore composite indexes
├── firebase.json                # Firebase CLI config
├── trackers.json                # BitTorrent tracker list (WebTorrent)
├── api/
│   ├── aniwatch.ts              # Vercel serverless — aniwatch API
│   └── stream.ts                # Vercel serverless — stream proxy
├── functions/
│   ├── aniwatch.ts              # Cloudflare Pages function — aniwatch API
│   └── stream.ts                # Cloudflare Pages function — stream proxy
├── netlify/functions/
│   ├── aniwatch.ts              # Netlify function — aniwatch API
│   └── stream.ts                # Netlify function — stream proxy
├── server/
│   ├── providers/
│   │   ├── index.js             # Tiered concurrent provider orchestrator
│   │   ├── http.js              # SSRF-safe DoH HTTP helper + JS decoders
│   │   ├── match.js             # Title/season/episode fuzzy scoring engine
│   │   ├── zokoanime.js         # Tier 1 HLS provider
│   │   ├── shiro.js             # Tier 1 HLS provider (anv.to)
│   │   ├── hianime.js           # Tier 1 HLS provider (ported from ny-cli)
│   │   ├── shonen.js            # Tier 1 HLS provider
│   │   ├── animeheaven.js       # Tier 2 MP4 provider
│   │   └── vidsrc.js            # Tier 2 embed provider (ported from ny-cli)
│   └── utils/
│       └── ssrfGuard.js         # IP/DNS-rebinding SSRF guard + header sanitization
├── src/
│   ├── components/
│   │   ├── AnimePlayer.tsx      # Episode source loading + abort handling
│   │   ├── VideoPlayer.tsx      # HLS.js player with 4-phase error recovery
│   │   ├── CommentsSection.tsx  # Threaded comments with real-time Firestore sync
│   │   ├── Header.tsx           # Nav bar, search, GitHub star badge, auth state
│   │   ├── GitHubStarButton.tsx # Live-updating glassmorphism GitHub star pill
│   │   ├── HeroSection.tsx      # Homepage hero with trending anime
│   │   ├── ContinueWatching.tsx # Resume cards from Firebase history
│   │   ├── CategoryRow.tsx      # Horizontal scrolling anime row
│   │   ├── AnimeCard.tsx        # Anime card with hover actions
│   │   ├── AvatarSelector.tsx   # MAL character avatar picker
│   │   ├── SearchBar.tsx        # Search with debounce
│   │   ├── SearchFilters.tsx    # Genre/type/status filters
│   │   ├── InstallPrompt.tsx    # PWA install banner
│   │   ├── NotificationPermissionBanner.tsx # Browser notification permission CTA
│   │   ├── EpisodeReleaseNotifier.tsx # Background new-episode alert checker
│   │   ├── RandomAnimeButton.tsx # Shuffle/discover button
│   │   ├── NetworkStatus.tsx    # Offline/online indicator
│   │   └── ui/                  # shadcn/ui components (Radix primitives)
│   ├── pages/
│   │   ├── Index.tsx            # Homepage
│   │   ├── AnimeDetails.tsx     # Anime info + episode list + comments
│   │   ├── VideoPage.tsx        # Video player page
│   │   ├── AnimeList.tsx        # Browse/category pages
│   │   ├── Profile.tsx          # User profile + avatar
│   │   ├── Settings.tsx         # Account settings + password change
│   │   ├── SignIn.tsx           # Email/Google sign-in
│   │   ├── SignUp.tsx           # Registration
│   │   ├── ForgotPassword.tsx   # Password reset request
│   │   ├── ResetPassword.tsx    # Password reset form
│   │   ├── Notifications.tsx    # Airing countdown notifications
│   │   ├── CliLogin.tsx         # ny-cli token auth page
│   │   └── NotFound.tsx         # 404 page
│   ├── services/
│   │   ├── aniwatchApiService.ts   # API client: search/info/episodes/sources + cache/abort/retry
│   │   ├── firebaseAuthService.ts  # Firebase Auth wrapper + Firestore user CRUD
│   │   ├── commentService.ts       # Firestore comments: CRUD + real-time listeners + toggleLike
│   │   ├── animeService.ts         # Jikan API wrapper for anime metadata
│   │   ├── animeDataService.ts     # Supplementary Firestore read operations
│   │   ├── streamProxyService.ts   # Builds /stream proxy URLs with encoded headers
│   │   ├── episodeNotificationService.ts # Browser notification permissions & release checker
│   │   ├── animeAvatarService.ts   # Anime avatar helper (nekos.life + preset fallback)
│   │   └── characterService.ts     # Anime character data via Jikan
│   ├── hooks/
│   │   ├── useAnimeData.tsx        # Data fetching hooks (TanStack Query)
│   │   ├── useAnimeDetails.ts      # Anime detail queries
│   │   ├── useAiringCountdown.ts   # Per-anime countdown timer
│   │   ├── use-mobile.tsx          # Viewport breakpoint hook
│   │   └── use-toast.ts            # Toast notification hook
│   ├── lib/
│   │   ├── apiConfig.ts            # Shared backend URL resolver (VITE_API_URL / Render default)
│   │   ├── seo.tsx                 # SEO meta tag helpers (react-helmet-async)
│   │   └── utils.ts                # Tailwind cn() utility
│   └── config/
│       └── firebase.ts             # Firebase app + Auth + Firestore initialization
├── scripts/
│   ├── generate-sitemap.ts         # Sitemap builder (runs post-build)
│   └── provider-health-check.mjs   # Active provider health verifier (npm run health:provider)
├── public/                         # Static assets (icons, manifest, sw.js, _headers, _redirects)
├── render.yaml                     # Render deployment config
├── vercel.json                     # Vercel deployment config
├── wrangler.toml                   # Cloudflare Pages deployment config
└── netlify.toml                    # Netlify deployment config
```
