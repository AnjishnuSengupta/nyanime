<div align="center">

<img src="public/og-image.png" alt="NyAnime Banner" width="100%" />

<br/>
<br/>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://readme-typing-svg.demolab.com?font=Archivo&weight=800&size=34&duration=2500&pause=1000&color=5B8CFF&center=true&vCenter=true&width=680&lines=Ad-Free+Anime+on+the+Light+Table;Next.js+16+%2B+Tiered+Streaming+Engine;Cloudflare+Workers+%26+Self-Hosted+Ready" />
  <source media="(prefers-color-scheme: light)" srcset="https://readme-typing-svg.demolab.com?font=Archivo&weight=800&size=34&duration=2500&pause=1000&color=2F63E8&center=true&vCenter=true&width=680&lines=Ad-Free+Anime+on+the+Light+Table;Next.js+16+%2B+Tiered+Streaming+Engine;Cloudflare+Workers+%26+Self-Hosted+Ready" />
  <img src="https://readme-typing-svg.demolab.com?font=Archivo&weight=800&size=34&duration=2500&pause=1000&color=5B8CFF&center=true&vCenter=true&width=680&lines=Ad-Free+Anime+on+the+Light+Table;Next.js+16+%2B+Tiered+Streaming+Engine" alt="Typing SVG" />
</picture>

<br/>

[![Website](https://img.shields.io/badge/Live-nyanime.qd.je-5B8CFF?style=for-the-badge&logo=cloudflare&logoColor=white)](https://www.nyanime.qd.je)
[![Next.js](https://img.shields.io/badge/Next.js-16-0D1014?style=for-the-badge&logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![License](https://img.shields.io/badge/License-MIT-ECE8DF?style=for-the-badge&logoColor=0D1014)](LICENSE)
[![Stars](https://img.shields.io/github/stars/AnjishnuSengupta/nyanime?style=for-the-badge&color=5B8CFF&logo=github)](https://github.com/AnjishnuSengupta/nyanime/stargazers)

<br/>

> **v4.0 — Light Table Edition** (`main-v2`): Rebuilt from the ground up on Next.js 16 App Router, React 19, and `@opennextjs/cloudflare` — replacing the legacy v3 React/Vite/Express SPA with a physical animation-cel design system, edge-native Cloudflare Worker + Pages architecture, same-origin stream proxy, and zero-ad playback.

**[Launch App →](https://www.nyanime.qd.je)** &nbsp;·&nbsp; **[Mirror (qzz.io) →](https://nyanime.qzz.io)** &nbsp;·&nbsp; **[Legacy v3 Archive →](https://old.nyanime.qd.je)** &nbsp;·&nbsp; **[Architecture Guide](ARCHITECTURE.md)** &nbsp;·&nbsp; **[NY-CLI →](https://github.com/AnjishnuSengupta/ny-cli)**

</div>

<br/>

---

## 🌐 Live Deployments & Branches

| Edition | Branch | Live URL | Hosting & Routing |
|:--------|:-------|:---------|:------------------|
| **NyAnime v4.0 (Primary)** | [`main-v2`](https://github.com/AnjishnuSengupta/nyanime/tree/main-v2) | **[www.nyanime.qd.je](https://www.nyanime.qd.je)** | Cloudflare Pages (`nyanime-v2.pages.dev`) → `NYANIME_WORKER` Service Binding → `@opennextjs/cloudflare` Worker (`nyanime-v2`) |
| **NyAnime v4.0 (Cloudflare Direct)** | `main-v2` | **[nyanime.qzz.io](https://nyanime.qzz.io)** | Cloudflare Worker Custom Domain (`nyanime-v2.anjishnusengupta947.workers.dev`) |
| **NyAnime v3.1.0 (Legacy)** | [`main`](https://github.com/AnjishnuSengupta/nyanime/tree/main) | **[old.nyanime.qd.je](https://old.nyanime.qd.je)** | Legacy Cloudflare Pages (`nyanime.pages.dev`) + Render backend |

<br/>

---

## ✨ What Changed: v3 UI → v4 "Light Table" UI

NyAnime v4 (`nyanimev2`) retires the v3.1.0 React 18 / Vite 7 / Express 5 dark-violet dashboard UI and introduces the **Light Table** design system inspired by traditional cel animation studios:

| Dimension | Legacy v3.1.0 UI | New v4.0.0 Light Table UI |
|:----------|:-----------------|:--------------------------|
| **Framework & Routing** | React 18 + Vite 7 SPA + separate Express 5 server (`server.js`) | **Next.js 16 (App Router + Turbopack)** + React 19 RSC & unified Route Handlers |
| **Visual Identity** | Translucent dark violet neon cards (`#a855f7` gradients, heavy blur) | **Animation Light Table** (`#0D1014` dark ink / `#F1EFE9` paper, `#5B8CFF` blueline accent, `Archivo` + `Zen Kaku Gothic New`) |
| **Spotlight & Motion** | Static/basic hero slider | **3D CSS-variable Cel Stack Spotlight** with gyroscope/pointer parallax, peg-hole controls, GSAP ScrollTrigger cel explode on scroll, plus a **15s closed-palm twitching finger scroll cue** and **30s auto-scroll** to the weekly schedule |
| **Navigation & Discovery** | Top bar + category grid | Sticky frosted acetate top bar, **Cmd/Ctrl+K Command Palette**, mobile bottom thumb dock, 3D Genre Cylinder, and View Transitions |
| **Network & Anti-Block** | Client-heavy external requests + Express proxy | Server-side **custom `1.1.1.1`/`8.8.8.8` DoH/DNS** + HTTP keep-alive agent, **SWR catalog cache**, same-origin **`/api/media`** artwork proxy fallback, **`/stream`** M3U8 proxy, and **`ShieldNoticeModal`** blocker recovery |
| **Player UX** | Basic Plyr/HLS.js wrapper | Custom Light Table **HLS.js** theater player with validated **Skip Intro / Outro**, lights-off mode, speed/quality selectors, `jimaku.cc` + provider VTT tracks, 10s next-ep countdown ring, and touch swipe brightness/volume + 2x hold |
| **Edge Deployment** | Render monolith + separate Functions on `www.nyanime.qd.je` | **`@opennextjs/cloudflare` Worker (`nyanime-v2`)** + **Cloudflare Pages Service Binding (`nyanime-v2.pages.dev`)** on `www.nyanime.qd.je` & `nyanime.qzz.io`, with Kitsu + AniZip edge fallback & `staticAssetsIncrementalCache` (`old.nyanime.qd.je` preserves v3) |

<br/>

---

## 🧭 Core Features

```
╭─────────────────────────────────────────────────────────────────╮
│   ▸ 5 Tier-1 Direct Providers    ▸ Same-Origin /stream Proxy    │
│   ▸ 2 Tier-2 Embed Fallbacks     ▸ Same-Origin /api/media Proxy │
│   ▸ jimaku.cc + Provider VTT     ▸ 1.1.1.1 / 8.8.8.8 Custom DNS │
│   ▸ Fixed Skip Intro / Outro     ▸ Light & Dark Paper Themes    │
│   ▸ Cmd+K Command Palette        ▸ 15s/30s Palm Scroll Cue      │
│   ▸ Firebase + Local-First Sync  ▸ NY-CLI Cloud Sync APIs       │
│   ▸ SSRF & DNS-Rebinding Guard   ▸ Cloudflare Workers Ready     │
╰─────────────────────────────────────────────────────────────────╯
```

<details>
<summary><b>📺 Video Player & Streaming Engine</b></summary>

<br/>

| Feature | Description |
|:--------|:------------|
| **⚡ Tier 1 Direct HLS & MP4** | Concurrent extraction from **ZokoAnime**, **Shiro**, **HiAnime**, **Shonen**, and **AnimeHeaven** with fuzzy title/season scoring |
| **📺 Tier 2 Embed Fallbacks** | **MegaPlay** and **VidSrc** (Cinemeta IMDb mapping) provide instant zero-downtime fallback playback |
| **🛡️ Same-Origin Proxy (`/stream`)** | Rewrites M3U8 playlists, encryption keys, and video segments server-side without Chromium `Sec-Fetch-*` bot headers, backed by SSRF & DNS-rebinding guards |
| **🖼️ Image Proxy (`/api/media`)** | Automatic `PosterCard` fallback if an ISP or browser blocks `s4.anilist.co` / `cdn.myanimelist.net` |
| **📝 Subtitles (`jimaku.cc` + Native)** | Provider VTT tracks merged with `jimaku.cc` lookup by AniList ID |
| **⏭️ Skip Intro & Skip Outro** | Validates provider timestamps (`end > start + 5`), respects profile toggle, sits above bottom control chrome (`z-30`) with click isolation |
| **⌨️ Shortcuts & Mobile Gestures** | `Space/K`, `J/L`, `←/→`, `0-9`, `F`, `M`, `N`, `Shift+?` plus mobile double-tap ±10s, hold 2x speed, and vertical swipe volume/brightness |

</details>

<details>
<summary><b>👤 Accounts, Library, Notifications & CLI Sync</b></summary>

<br/>

| Feature | Description |
|:--------|:------------|
| **🔐 Hybrid Auth (Firebase + Offline Store)** | Email/password & Google OAuth (`COOP: same-origin-allow-popups`) plus password reset routes (`/forgot-password`, `/reset-password`) and graceful localStorage guest mode |
| **☁️ Cross-Device Firestore & NY-CLI Sync** | Watch progress, Watchlist (`watching` / `plan` / `completed`), Favorites, History, and Playback Preferences synced across web and `ny-cli` (`/api/cli/*`, `/cli-login`) |
| **🔔 Episode Release Notifier** | Live airing countdowns & notification popover when followed series drop new episodes |
| **💬 Real-Time Comments** | Threaded Firestore comments with replies and optimistic likes per anime |
| **🛡️ Browser Shield Recovery (`ShieldNoticeModal`)** | Detects content-blocker interruptions and offers one-click retry/reload guidance |
| **📱 Installable PWA** | Light-table SVG/PNG icons, `manifest.webmanifest`, offline fallback `sw.js`, and network status pill |

</details>

<br/>

---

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

[![NY-CLI](https://img.shields.io/badge/NY--CLI-Terminal%20Client-5B8CFF?style=for-the-badge&logo=gnometerminal&logoColor=white)](https://github.com/AnjishnuSengupta/ny-cli)

</div>

```bash
# One-line install
curl -sL https://raw.githubusercontent.com/AnjishnuSengupta/ny-cli/main/install.sh | sh

# Or via npm
npm install -g @anjishnusengupta/ny-cli
```

<br/>

---

## 🚀 Quick Start

### Prerequisites

- **Node.js** `20.19+` or `22+`
- **npm** (package manager for dependencies & OpenNext Cloudflare builds)
- **Firebase** project (optional — app runs cleanly with local persistence if omitted)

### Local Development

```bash
# Clone the v4 Light Table branch
git clone -b main-v2 https://github.com/AnjishnuSengupta/nyanime.git
cd nyanime

# Install dependencies
npm install

# Configure environment variables
cp .env.example .env.local

# Start Next.js 16 dev server on http://localhost:3000
npm run dev
```

### Production, Standalone & Cloudflare Deployments

```bash
# Standard Next.js standalone build & server
npm run build
npm run start

# Cloudflare Workers build & deploy (@opennextjs/cloudflare)
npm run build:cf
npm run deploy:cf

# Cloudflare Pages proxy bundle (bound via NYANIME_WORKER service binding)
npm run build:pages-proxy

# Generate Cloudflare binding types
npm run cf-typegen
```

### Environment Variables

See `.env.example` for all supported keys:

```env
# Site URL (SEO, sitemap, robots, OAuth callbacks)
NEXT_PUBLIC_SITE_URL=https://www.nyanime.qd.je

# Firebase Web SDK (optional for local-only usage)
NEXT_PUBLIC_FIREBASE_API_KEY=your_api_key
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=your_project.firebaseapp.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=your_project_id
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=your_project.appspot.com
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
NEXT_PUBLIC_FIREBASE_APP_ID=your_app_id

# Server integrations
FIREBASE_SERVICE_ACCOUNT={"type":"service_account",...}
JIMAKU_API_TOKEN=your_jimaku_token
```

<br/>

---

## 🛠️ Tech Stack

| Layer | Technologies |
|:-----:|:-------------|
| **Framework** | Next.js 16 (App Router), React 19, TypeScript 5 |
| **Styling & Motion** | Tailwind CSS v4, Motion (`motion/react`), GSAP (`ScrollTrigger`), Lenis, Lucide Icons |
| **Streaming & Media** | `hls.js`, Tier 1/2 multi-provider resolvers, `/stream` M3U8 proxy, `/api/media` image proxy, `jimaku.cc` |
| **Networking & Security** | Cloudflare `1.1.1.1` / Google `8.8.8.8` custom DNS, keep-alive agents, SSRF & DNS-rebinding guard, COOP/CSP headers |
| **Cloudflare Edge** | `@opennextjs/cloudflare`, `wrangler.jsonc` (`nodejs_compat`, Smart Placement, Observability logs & traces) |
| **Data & Auth** | AniList GraphQL + Jikan SWR cache, Firebase Auth 13, Cloud Firestore, Firebase Admin SDK 14 |

<br/>

---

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

## Credits & Thanks

- **Provider Inspiration:** [ny-cli](https://github.com/AnjishnuSengupta/ny-cli) & [Seanime-Providers](https://github.com/Seanime-contributions/Seanime-Providers)
- **Subtitle Source:** [jimaku.cc](https://jimaku.cc)
- **Metadata APIs:** [AniList GraphQL](https://anilist.co) & [Jikan (MyAnimeList)](https://jikan.moe)

<br/>

---

## 📜 License & Disclaimer

Licensed under the **MIT License**.

*Educational project — NyAnime hosts no video files on its own servers. All streams and subtitles are resolved on demand from third-party public sources.*

**Made by [Anjishnu](https://github.com/AnjishnuSengupta)**
