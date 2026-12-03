<div align="center">

<img src="public/og-image.png" alt="NyAnime Banner" width="100%" />

# ✦ NyAnime

<samp>ネコアニメ — Your Cozy Corner for Anime Streaming</samp>

<br/>

[![Version](https://img.shields.io/badge/v3.1.0-a855f7?style=flat-square&label=release)](https://github.com/AnjishnuSengupta/nyanime/releases)
[![Live](https://img.shields.io/badge/www.nyanime.qd.je-online-22c55e?style=flat-square&logo=render&logoColor=white)](https://www.nyanime.qd.je)
[![License](https://img.shields.io/badge/MIT-3b82f6?style=flat-square&label=license)](LICENSE)
[![Stars](https://img.shields.io/github/stars/AnjishnuSengupta/nyanime?style=flat-square&color=fbbf24)](https://github.com/AnjishnuSengupta/nyanime/stargazers)
[![Instagram](https://img.shields.io/badge/anjishnu.prolly-E4405F?style=flat-square&logo=instagram&logoColor=white)](https://www.instagram.com/anjishnu.prolly)

<br/>

<kbd>[🌐 **Live Demo**](https://www.nyanime.qd.je)</kbd>&nbsp;&nbsp;
<kbd>[🖥️ **Terminal Client**](https://github.com/AnjishnuSengupta/ny-cli)</kbd>&nbsp;&nbsp;
<kbd>[🐛 **Report Bug**](https://github.com/AnjishnuSengupta/nyanime/issues)</kbd>

<br/>

</div>

---

<br/>

## 🎯 What's New in v3.1.0

<table>
<tr>
<td>🌐</td>
<td><b>Domain Migration to <code>www.nyanime.qd.je</code></b></td>
<td>Migrated canonical site URLs, SEO metadata, sitemaps, redirects, Cloudflare Pages, and Firebase Auth configuration from <code>nyanime.qzz.io</code> to <b>www.nyanime.qd.je</b> (with 301 redirects preserved on the legacy domain).</td>
</tr>
<tr>
<td>⚡</td>
<td><b>Streamlined Multi-Provider Streaming Engine</b></td>
<td>Concurrent resolution across <b>5 Tier 1 direct HLS/MP4 providers</b> (ZokoAnime, Shiro, HiAnime, Shonen, AnimeHeaven) alongside <b>WebTorrent P2P</b> and <b>Tier 2 embed fallbacks</b> (MegaPlay, VidSrc). Removed dead upstream scrapers (AniTVPlus, AnimeTosho search, waifu.pics).</td>
</tr>
<tr>
<td>🔒</td>
<td><b>Hardened Security &amp; Proxy Layer</b></td>
<td>Strict SSRF guard (blocks loopback, RFC1918, CGNAT, and cloud IMDS endpoints with socket-time DNS rebinding protection), Helmet CSP headers, production error sanitization, and static/dev blocking for sensitive config files.</td>
</tr>
<tr>
<td>🔔</td>
<td><b>Notifications System</b></td>
<td>Live airing countdowns for every anime in your watch history. The bell icon in the header pulses red when an episode airs within the hour. Full <code>/notifications</code> page with per-anime live timers.</td>
</tr>
<tr>
<td>🛡️</td>
<td><b>Jikan API Resilience</b></td>
<td>The backend acts as a resilient proxy for Jikan metadata featuring an in-memory <b>Stale-While-Revalidate (SWR) cache</b>, seamlessly falling back to <b>AniList GraphQL</b> during upstream outages.</td>
</tr>
<tr>
<td>⌨️</td>
<td><b>Keyboard Shortcuts</b></td>
<td>Full keyboard control in the video player — Space/K (play/pause), arrow keys (seek/volume), F (fullscreen), M (mute), N (next episode), 0–9 (decile jump), and Shift+? for a help dialog. Disabled for iframe embeds.</td>
</tr>
<tr>
<td>📱</td>
<td><b>PWA Support</b></td>
<td>Installable progressive web app with proper app icons, a real service worker (cache-first for assets, network-first for navigation), and a branded install banner. Works offline for cached pages.</td>
</tr>
<tr>
<td>💬</td>
<td><b>Threaded Comment Replies</b></td>
<td>One-level-deep threaded replies on the comment system with inline reply input, lazy-loaded reply subscriptions, and animated expand/collapse on Firebase Firestore.</td>
</tr>
<tr>
<td>🎲</td>
<td><b>Random Anime &amp; Smooth Transitions</b></td>
<td>Header shuffle button for instant anime discovery, plus CSS-only fade + slide-up route transitions and staggered episode grid animations.</td>
</tr>
</table>

<br/>

---

<br/>

## ✨ Features

<div align="center">

```
╭─────────────────────────────────────────────────────────────────╮
│                                                                 │
│   🎬  STREAMING          👤  EXPERIENCE        🔧  TECHNICAL    │
│   ───────────────        ───────────────       ───────────────  │
│                                                                 │
│   ▸ 5 Direct Providers   ▸ User Accounts       ▸ React 18 + TS  │
│   ▸ Torrent P2P          ▸ Watch History       ▸ Vite 7 Build   │
│   ▸ HLS + MP4 Adaptive   ▸ Favorites List      ▸ Express 5 API  │
│   ▸ Sub/Dub Toggle       ▸ Cross-Device Sync   ▸ WebTorrent     │
│   ▸ jimaku.cc Subtitles  ▸ Custom Avatars      ▸ HLS.js Player  │
│   ▸ Skip Intro/Outro     ▸ Dark/Light Mode     ▸ SSRF Protected │
│   ▸ Keyboard Ctrl        ▸ PWA Install         ▸ Cloudflare Ready│
│   ▸ Random Anime         ▸ Notifications       ▸ Firestore RT   │
│                                                                 │
╰─────────────────────────────────────────────────────────────────╯
```

</div>

<br/>

<details>
<summary><b>📺 Video Player Highlights</b></summary>

<br/>

| Feature | Description |
|:--------|:------------|
| **⚡ Tier 1 Direct HLS & MP4** | Concurrent playback from **ZokoAnime**, **Shiro**, **HiAnime**, **Shonen**, and **AnimeHeaven** through a same-origin HLS/MP4 proxy |
| **🧲 Torrent P2P Streaming** | WebTorrent streams magnet releases directly in the browser via `/api/torrent-stream` |
| **📺 Tier 2 Embed Fallbacks** | **MegaPlay** and **VidSrc** (Cinemeta IMDb mapping) provide zero-downtime fallback sources |
| **📝 Subtitles (Provider + jimaku.cc)** | Native VTT subtitles from providers merged with jimaku.cc tracks by AniList ID — no ffmpeg sidecar needed |
| **⏭️ Skip Intro/Outro** | Smart buttons appear during intro and outro segments |
| **⏪⏩ Quick Seek** | Instant ±10 second skip buttons for precise playback control |
| **🔁 Auto-Retry** | Multi-phase error recovery across direct streams, torrents, and embed fallbacks |
| **📍 Resume Playback** | Continue from exactly where you left off with smart episode progression |
| **🎚️ Server Selector** | Switch between multiple independent streaming servers on the fly |
| **⌨️ Keyboard Shortcuts** | Play/pause, seek, volume, fullscreen, mute, next episode, and decile jumps |

</details>

<details>
<summary><b>👤 User Experience Features</b></summary>

<br/>

| Feature | Description |
|:--------|:------------|
| **🔐 Secure Auth** | Firebase authentication with email/password and Google OAuth |
| **📜 Smart History** | Auto-tracking with intelligent duplicate prevention |
| **🔄 Auto-Progress** | Automatically advance to next episode on 97%+ completion |
| **🗑️ Auto-Cleanup** | Completed series removed automatically from Continue Watching |
| **❤️ Favorites** | Save your favorite anime for instant access |
| **☁️ Cloud Sync** | Seamless sync across web and `ny-cli` via Firebase |
| **🎨 Customization** | Choose from 50+ anime character avatars |
| **🌓 Themes** | Dark and light mode with smooth transitions |
| **🔔 Notifications** | Live airing countdowns with pulsing bell badge for upcoming episodes |
| **💬 Threaded Comments** | Real-time Firestore comments with one-level-deep replies |
| **📱 PWA Support** | Install as a native app with offline caching and install prompt |
| **🎲 Random Anime** | Discover new anime with a single click from the header |

</details>

<br/>

---

<br/>

## 🖥️ NY-CLI — Watch from Your Terminal

<div align="center">

```
╔══════════════════════════════════════════╗
║                                          ║
║   $ ny-cli search "one piece"            ║
║                                          ║
║   Searching...                           ║
║   Found: One Piece (1120 eps)            ║
║   Playing episode 1120...                ║
║                                          ║
╚══════════════════════════════════════════╝
```

[![NY-CLI](https://img.shields.io/badge/NY--CLI-Terminal%20Client-a855f7?style=for-the-badge&logo=gnometerminal&logoColor=white)](https://github.com/AnjishnuSengupta/ny-cli)

</div>

Love the command line? **NY-CLI** brings the full NyAnime experience to your terminal!

```bash
# One-line install
curl -sL https://raw.githubusercontent.com/AnjishnuSengupta/ny-cli/main/install.sh | sh

# Or via npm
npm install -g @anjishnusengupta/ny-cli
```

<div align="center">

**Features:** `Search` · `Trending` · `Continue Watching` · `Cloud Sync` · `MPV/VLC Support`

👉 [**Get NY-CLI →**](https://github.com/AnjishnuSengupta/ny-cli)

</div>

<br/>

---

<br/>

## 🚀 Quick Start

<br/>

### Prerequisites

- **Node.js** 20.19+ or 22+
- **npm**
- **Firebase** project (for auth & Firestore database)

<br/>

### Installation

```bash
# Clone the repository
git clone https://github.com/AnjishnuSengupta/nyanime.git
cd nyanime

# Install dependencies
npm install

# Copy environment template and fill in your values
cp .env.example .env

# Start development server (frontend :8080 + backend :3000)
npm run dev
```

<br/>

### Environment Setup

The minimum required variables are your Firebase credentials:

```env
VITE_FIREBASE_API_KEY=your_api_key
VITE_FIREBASE_AUTH_DOMAIN=your_project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your_project_id
VITE_FIREBASE_STORAGE_BUCKET=your_project.appspot.com
VITE_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
VITE_FIREBASE_APP_ID=your_app_id
```

**For subtitles**, add your free [jimaku.cc](https://jimaku.cc) API token:

```env
JIMAKU_API_TOKEN=your_jimaku_token
```

> Get your free token at **jimaku.cc → Account Settings → API**

**Health Check Providers:**

```bash
npm run health:provider
```

Open **[localhost:8080](http://localhost:8080)** and start watching! 🎉

<br/>

---

<br/>

## 🛠️ Tech Stack

<br/>

<div align="center">

| Layer | Technologies |
|:-----:|:-------------|
| **Frontend** | ![React](https://img.shields.io/badge/React_18-61DAFB?style=flat-square&logo=react&logoColor=black) ![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white) ![Vite](https://img.shields.io/badge/Vite_7-646CFF?style=flat-square&logo=vite&logoColor=white) ![Tailwind](https://img.shields.io/badge/Tailwind-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white) |
| **Backend** | ![Express](https://img.shields.io/badge/Express_5-000000?style=flat-square&logo=express&logoColor=white) ![Node.js](https://img.shields.io/badge/Node.js-339933?style=flat-square&logo=nodedotjs&logoColor=white) ![Helmet](https://img.shields.io/badge/Helmet-Security-22c55e?style=flat-square) |
| **Streaming** | ![HLS.js](https://img.shields.io/badge/HLS.js-FF6600?style=flat-square&logo=javascript&logoColor=white) ![WebTorrent](https://img.shields.io/badge/WebTorrent-P2P-a855f7?style=flat-square) ![Cloudflare Pages](https://img.shields.io/badge/Cloudflare_Pages-F38020?style=flat-square&logo=cloudflare&logoColor=white) |
| **Services** | ![Firebase](https://img.shields.io/badge/Firebase-FFCA28?style=flat-square&logo=firebase&logoColor=black) ![jimaku.cc](https://img.shields.io/badge/jimaku.cc-Subtitles-22c55e?style=flat-square) |
| **Metadata** | ![Jikan](https://img.shields.io/badge/Jikan-Primary_Data-1e40af?style=flat-square) ![AniList](https://img.shields.io/badge/AniList-GraphQL_Fallback-0284c7?style=flat-square) ![Cinemeta](https://img.shields.io/badge/Cinemeta-IMDb_Mapping-6366f1?style=flat-square) |

</div>

<br/>

---

<br/>

## 🎬 Streaming Architecture

NyAnime uses a **tiered multi-provider streaming orchestrator** (`/api/anime/:anilistId/playback`) combining instant direct streams, P2P torrents, and embed fallbacks:

### Provider Tiers

| Tier | Providers | Protocol | Audio |
|:----:|:----------|:---------|:------|
| **Tier 1 (Direct)** | **ZokoAnime**, **Shiro**, **HiAnime**, **Shonen** | Direct HLS (`.m3u8`) + VTT Subtitles | Sub & Dub (`zokoanime`, `shiro`, `hianime`), Sub (`shonen`) |
| **Tier 1 (Direct MP4)** | **AnimeHeaven** | Direct MP4 (`206` Range streaming) | Sub |
| **Tier 3 (P2P)** | **WebTorrent** | Magnet P2P streaming (`/api/torrent-stream`) | Sub & Dub |
| **Tier 2 (Embed Fallback)** | **MegaPlay**, **VidSrc** | Browser iframe embed (`megaplay.buzz`, `vidsrc.to`) | Sub & Dub |

### Request Flow

```
User clicks episode
       ↓
  resolveAnimeMetadata (AniList GraphQL: maps MAL ↔ AniList IDs, titles, year)
       ↓
  ┌────┴─────────────────────────────────────────────────────────┐
  │  Concurrent Orchestration (Promise.allSettled)               │
  │                                                              │
  │  • Tier 1 Direct Providers → ZokoAnime, Shiro, HiAnime,      │
  │                              Shonen, AnimeHeaven             │
  │  • jimaku.cc Subtitles     → Episode .vtt / .srt tracks      │
  │  • Tier 2 Fallback (<2 T1) → VidSrc (via Cinemeta IMDb)      │
  └────┬─────────────────────────────────────────────────────────┘
       ↓
  Deduplicated & latency-ranked streams proxied via /stream?url=...
  (SSRF-guarded, preserves Cookie/Origin/Referer across M3U8 playlists)
```

### Render Free Tier Compatibility

| Setting | Value | Reason |
|:--------|:------|:-------|
| `dht` | `false` | UDP — blocked on Render free tier |
| `utp` | `false` | UDP — blocked on Render free tier |
| `lsd` | `false` | LAN-only — useless on a server |
| `maxConns` | `20` | Prevents OOM on 512 MB RAM limit |
| Peer wait | `20s` | Render TCP to trackers is ~5–8s slower |

<br/>

---

<br/>

## 📦 Deployment

<br/>

### Cloudflare Pages (Frontend + Edge Functions)

`wrangler.toml`, `functions/stream.ts`, `functions/aniwatch.ts`, and `public/_headers` are pre-configured for Cloudflare Pages GitHub auto-deployment:

| Setting | Value |
|:--------|:------|
| **Build Command** | `npm run build` |
| **Build Output Directory** | `dist` |
| **Node Version** | Set `NODE_VERSION=22` (or `20.19+`) in Cloudflare Pages environment variables |
| **Frontend API Target** | Set `VITE_API_URL` to your Render backend URL (e.g. `https://nyanime-5nwv.onrender.com`) |
| **Edge Stream Proxy** | Optionally set `RENDER_STREAM_PROXY` in Cloudflare Functions to relay CDN traffic via Render |

### Render (Backend API + Stream & Torrent Engine)

Configured in [render.yaml](render.yaml):

<table>
<tr>
<td><b>Build Command</b></td>
<td><code>npm install --include=dev && npm run build</code></td>
</tr>
<tr>
<td><b>Start Command</b></td>
<td><code>npm start</code></td>
</tr>
<tr>
<td><b>Health Check</b></td>
<td><code>/api/health</code></td>
</tr>
</table>

#### Required Environment Variables (Render Dashboard)

| Variable | Required | Description |
|:---------|:--------:|:------------|
| `VITE_FIREBASE_*` (×6) | ✅ | Firebase project credentials |
| `JIMAKU_API_TOKEN` | ⭐ | jimaku.cc subtitle API token (free) |
| `NODE_ENV` | ✅ | Set to `production` |

> **Note:** Render free tier has ~50s cold start on the first request. `VITE_API_URL` can be left empty when serving frontend + backend from the same Render service.

<br/>

---

<br/>

## 📁 Project Structure

```
nyanime/
├── 📂 src/
│   ├── 📂 components/
│   │   ├── VideoPlayer.tsx        # HLS.js + MP4 + WebTorrent player with keyboard shortcuts
│   │   ├── AnimePlayer.tsx        # Playback orchestrator client + MegaPlay + subtitle merging
│   │   ├── CommentsSection.tsx    # Threaded comments with replies
│   │   ├── Header.tsx             # Nav bar with search, GitHub star pill, bell badge, and random button
│   │   ├── GitHubStarButton.tsx   # Glassmorphism navbar GitHub button with live repo star count
│   │   ├── InstallPrompt.tsx      # PWA install banner
│   │   ├── RandomAnimeButton.tsx  # Shuffle/discover button
│   │   └── ui/                    # shadcn/ui components
│   ├── 📂 pages/
│   │   ├── Index.tsx              # Homepage browse sections and footer
│   │   ├── VideoPage.tsx          # Episode page — passes IDs and titles to AnimePlayer
│   │   └── Notifications.tsx      # Airing countdown notifications
│   ├── 📂 lib/
│   │   └── apiConfig.ts           # Backend API URL resolver (VITE_API_URL / Render)
│   ├── 📂 services/
│   │   ├── aniwatchApiService.ts  # Shared streaming types & API client
│   │   ├── commentService.ts      # Firestore comments + replies
│   │   └── streamProxyService.ts  # Same-origin proxy URL helpers
│   ├── 📂 hooks/
│   │   └── useAiringCountdown.ts  # Per-anime countdown timer hook
│   └── 📂 config/                 # Firebase & API config
├── 📂 server/
│   ├── 📂 providers/
│   │   ├── index.js               # Tiered concurrent provider orchestrator + metadata lookup
│   │   ├── http.js                # SSRF-safe DoH HTTP helper + XOR/DeanEdwards decoders
│   │   ├── match.js               # Title/season/year/episode fuzzy scoring engine
│   │   ├── zokoanime.js           # ZokoAnime Tier 1 HLS provider
│   │   ├── shiro.js               # Shiro (anv.to) Tier 1 HLS provider
│   │   ├── hianime.js             # HiAnime.at Tier 1 HLS provider (ported from ny-cli)
│   │   ├── shonen.js              # Shonen.to Tier 1 HLS provider
│   │   ├── animeheaven.js         # AnimeHeaven Tier 1 MP4 provider
│   │   └── vidsrc.js              # VidSrc Tier 2 embed provider (ported from ny-cli)
│   └── 📂 utils/
│       └── ssrfGuard.js           # IP/DNS-rebinding SSRF & header sanitization guard
├── 📂 functions/                  # Cloudflare Pages Functions (/stream, /aniwatch)
├── 📂 scripts/
│   ├── generate-sitemap.ts        # Sitemap builder
│   └── provider-health-check.mjs  # Active provider health verifier (`npm run health:provider`)
├── 📄 server.js                   # Express server — browse cache, orchestrator, stream & torrent proxy
├── 📄 wrangler.toml               # Cloudflare Pages configuration
├── 📄 render.yaml                 # Render deployment configuration
├── 📄 trackers.json               # Browser-safe WebTorrent tracker list
├── 📄 firestore.indexes.json      # Firestore composite indexes (comments + replies)
├── 📄 firestore.rules             # Firestore security rules
├── 📄 public/_headers             # Cloudflare Pages / Netlify security & cache headers
├── 📄 public/sw.js                # Service worker (cache-first assets, network-first navigation)
├── 📄 public/manifest.json        # PWA manifest with app icons
└── 📄 vite.config.ts              # Vite 7 configuration
```

<br/>

---

<br/>

## 🤝 Contributing

Contributions are welcome! Here's how you can help:

```bash
# 1. Fork the repository
# 2. Create your feature branch
git checkout -b feature/amazing-feature

# 3. Commit your changes
git commit -m "feat: add amazing feature"

# 4. Push to the branch
git push origin feature/amazing-feature

# 5. Open a Pull Request
```

<br/>

---

<br/>

## 🔗 Links & Resources

<div align="center">

| | |
|:-:|:-:|
| 🌐 **Website** | [www.nyanime.qd.je](https://www.nyanime.qd.je) |
| 🖥️ **Terminal Client** | [NY-CLI](https://github.com/AnjishnuSengupta/ny-cli) |

</div>

<br/>

---

<br/>

## ⭐ Star History

<div align="center">

<a href="https://www.star-history.com/?repos=AnjishnuSengupta%2Fnyanime&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=AnjishnuSengupta/nyanime&type=date&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=AnjishnuSengupta/nyanime&type=date&legend=top-left" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=AnjishnuSengupta/nyanime&type=date&legend=top-left" />
 </picture>
</a>

</div>

<br/>

---

<br/>

## Credits & Thanks

<div align="center">

| | |
|:-:|:-:|
| 🖥️ **Provider Inspiration** | [ny-cli](https://github.com/AnjishnuSengupta/ny-cli) & [Seanime-Providers](https://github.com/Seanime-contributions/Seanime-Providers) |
| 📝 **Subtitle Source** | [jimaku.cc](https://jimaku.cc) |
| 🎞️ **Metadata APIs** | [Jikan (MyAnimeList API)](https://jikan.moe) & [AniList GraphQL](https://anilist.co) |

</div>

<br/>

---

<br/>

## 📜 License

<div align="center">

This project is licensed under the **MIT License**.

Use freely. Give credit. Build cool things. 💜

</div>

<br/>

---

<br/>

<div align="center">

### ⚠️ Disclaimer

<samp>
This is an educational project. No video content is hosted on our servers.<br/>
All streams are sourced from public torrent trackers and third-party providers. Use responsibly.
</samp>

<br/>
<br/>

---

<br/>

<img src="https://capsule-render.vercel.app/api?type=waving&color=a855f7&height=100&section=footer" width="100%" />

<br/>

<samp>

*"In a world full of filler episodes, be the main arc."* ✦

</samp>

<br/>

**Made with 💜 by [Anjishnu](https://github.com/AnjishnuSengupta)**

[![Instagram](https://img.shields.io/badge/@anjishnu.prolly-E4405F?style=for-the-badge&logo=instagram&logoColor=white)](https://www.instagram.com/anjishnu.prolly)

<br/>

⭐ Star this repo if you found it useful!

</div>
