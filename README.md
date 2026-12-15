<div align="center">

<img src="public/og-image.png" alt="NyAnime Light Table Banner" width="100%" />

<br/><br/>

# NyAnime

<samp>ネコアニメ — Ad-Free Anime on the Light Table</samp>

<br/>

[![Live](https://img.shields.io/badge/Live-www.nyanime.qd.je-5B8CFF?style=flat-square&logo=cloudflare&logoColor=white)](https://www.nyanime.qd.je)
[![Next.js](https://img.shields.io/badge/Next.js-16-0D1014?style=flat-square&logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![License](https://img.shields.io/badge/License-MIT-ECE8DF?style=flat-square&labelColor=161B22)](LICENSE)
[![Stars](https://img.shields.io/github/stars/AnjishnuSengupta/nyanime?style=flat-square&color=5B8CFF&logo=github)](https://github.com/AnjishnuSengupta/nyanime/stargazers)

<br/>

**[Launch App →](https://www.nyanime.qd.je)** &nbsp;·&nbsp;
**[Mirror (qzz.io) →](https://nyanime.qzz.io)** &nbsp;·&nbsp;
**[Architecture →](ARCHITECTURE.md)** &nbsp;·&nbsp;
**[NY-CLI →](https://github.com/AnjishnuSengupta/ny-cli)** &nbsp;·&nbsp;
**[Legacy v3 →](https://old.nyanime.qd.je)**

</div>

<br/>

NyAnime v4 (`main-v2`, default branch) is rebuilt from the ground up on **Next.js 16 App Router**, **React 19**, and edge-native runtime infrastructure. Inspired by physical cel-animation light tables, it replaces the legacy v3 SPA with dark ink (`#0D1014`) and warm paper (`#F1EFE9`) surfaces, multi-provider HLS playback, edge-synced **Watch Together** screening rooms, **Light Table Cel Frame Snap**, crowd-sourced skip timings, Cloud Firestore community threads, and terminal watch sync.

---

## Live Walkthrough (Top-to-Bottom Home Showcase)

<div align="center">

<img src="public/screenshots/home-showcase.gif" alt="NyAnime v4 Top-to-Bottom Home Animation Walkthrough" width="100%" />

<sub>Full top-to-bottom homepage flow: 3D Cel Stack Spotlight with pointer parallax, ScrollTrigger transitions, discovery rails, 3D Genre Cylinder, weekly airing schedule, and Light Table studio footer.</sub>

</div>

---

## Interface Showcase

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="public/screenshots/player.png" alt="NyAnime Theater HLS Player with AniSkip and Multi-Server Switching" width="100%" />
      <br/>
      <sub><b>Theater HLS Player</b> — Multi-server failover (Direct HLS + Anikoto + Torrent), AniSkip OP/ED timings, non-overlapping Primary &amp; Secondary subtitles, and Exposure Sheet episode list.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="public/screenshots/browse.png" alt="NyAnime Catalog Browse and Filter Page" width="100%" />
      <br/>
      <sub><b>Catalog &amp; Discovery</b> — Genre filtering, season/year/format controls, score threshold slider, and instant Cmd/Ctrl+K command palette search.</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2" valign="top">
      <img src="public/screenshots/light-table-avatars.png" alt="NyAnime Light Table Theme and Anime Character Avatar Picker" width="100%" />
      <br/>
      <sub><b>Light Table Theme &amp; Character Avatars</b> — Switchable warm paper light mode (`#F1EFE9`), playback/alert preferences, and 23 curated anime character avatars synced to Firestore.</sub>
    </td>
  </tr>
</table>

---

## Deployments & Branches

| Edition | Branch | URL | Notes |
|:--------|:-------|:----|:------|
| **NyAnime v4 (Current)** | [`main-v2`](https://github.com/AnjishnuSengupta/nyanime/tree/main-v2) *(Default)* | **[www.nyanime.qd.je](https://www.nyanime.qd.je)** | Primary production deployment |
| **NyAnime v4 (Mirror)** | `main-v2` | **[nyanime.qzz.io](https://nyanime.qzz.io)** | Alternate domain mirror |
| **NyAnime v3 (Legacy)** | [`main`](https://github.com/AnjishnuSengupta/nyanime/tree/main) | **[old.nyanime.qd.je](https://old.nyanime.qd.je)** | Archived legacy v3 release |

---

## Core Features

### Streaming, Subtitles & Proxy Engine

- **Tiered Multi-Provider Extraction**: Resolves direct HLS/MP4 streams concurrently across **ZokoAnime**, **MegaPlay** (SubtleCrypto AES-256-CBC decryption via `/stream/ani/*`), **Anikoto** (`anikototv.to` / `anikotoapi.site` HLS + direct `Anikoto` iframe server), **JustAnime**, **Shiro**, **Shonen**, **HiAnime**, **KickAssAnime**, and **AnimeHeaven**, with **VidSrc** embed fallback and an opt-in **Torrent** server kept separate from auto-selected servers.
- **Smart Subtitle Control**: Automatically selects **English** as the primary subtitle for **Sub** anime and defaults subtitles to **Off** for **Dub** (with manual override anytime), prevents duplicate/overlapping tracks, and offers an optional **Secondary** subtitle stacked cleanly at the top of the frame.
- **Tuned `hls.js` + Zero-Copy `/stream` Edge Proxy**: Proactive segment prefetching (`startFragPrefetch`), 60s–180s buffering, position preservation across server switches, MIME normalization, edge segment caching, and strict SSRF & DNS-rebinding guards.
- **Real AniSkip OP/ED Timings**: Queries `/api/anime/[anilistId]/skip-times` (`api.aniskip.com`) matched to episode duration for accurate per-anime Skip Intro & Skip Outro pills.
- **Same-Origin Artwork & Subtitle Merging**: `/api/media` image proxy fallback paired with `jimaku.cc` and provider WebVTT subtitle tracks.

### Watch Together Screening Room (Edge-Synced)

- **Cloudflare Durable Object Sync**: Powered by SQLite-backed Durable Objects (`WatchRoom` & `RoomDirectory`) with WebSocket Hibernation and zero-wake heartbeat auto-responses so group screenings stay ultra-responsive inside free-tier limits.
- **NTP Clock & Drift Compensation**: Lowest-RTT clock offset calibration paired with thresholded smooth playback-rate nudging (`0.95x` / `1.05x`), hard-seek resync, scheduled countdown launches, and toggleable **Host Only** vs **Open Peg Bar** control modes.
- **Exposure Notes & Seekbar Ticks**: Pin timestamped comments (`Peak`, `Hype`, `Twist`, `Feels`, `Note`) that render as live cel overlays on the stage, clickable timeline heatmap ticks on the seek bar, and jump-to-frame bookmarks in the room drawer.
- **Animator Ready Check & Quick Polls**: Verify everyone's buffer is synced before unpausing, launch instant room polls (`Sub vs Dub`, `Next Episode`, or custom questions), and react in one click with the **Quick Stamp** bar beneath the player.
- **Instant Player & Lobby Launch**: Browse active public rooms at `/party` or launch a room directly from any episode's **Watch Party** control with automatic 6-hour idle cleanup.

### Community, Sync & Experience

- **Light Table Cel Frame Snap**: Zero-server `<canvas>` screenshot tool (`Snap Frame` / `C` shortcut) that captures the current buffered frame with an embossed Light Table cel stamp (`NYANIME · TITLE · EP N · MM:SS`) as a downloadable PNG.
- **1-Click Browse Moods & Binge Calculator**: Filter presets (`Cozy Night`, `Pure Sakuga`, `Mind-Bending`, `Top Movies`, `Airing Hot`) on `/browse` and live remaining binge / catch-up runtime calculations (`~Xh Ym`) in every series hero.
- **Legitimate Cloud Firestore Comments**: Real-time public comment feeds (`comments/{animeId}/items`), threaded replies, optimistic likes, and owner deletion governed by `firestore.rules` and composite indexes.
- **23 Curated Anime Character Avatars**: Selectable character portraits (`Naruto`, `Goku`, `Luffy`, `Levi`, `Rem`, etc.) synced directly to Firestore profiles and comments.
- **Hybrid Auth & Local-First Library**: Email/password, Google OAuth, and password reset alongside local persistence for Watchlist (`Watching`, `Plan`, `Completed`), Favorites, Watch History, and live Airing Notifications.
- **Motion & Keyboard UX**: Pointer-tilted 3D Spotlight hero, Light/Dark table switcher, random shuffle stack, Cmd/Ctrl+K quick search, mobile bottom thumb dock, installable PWA (`sw.js`), and full keyboard/touch player gestures.
- **Terminal Companion (`NY-CLI`)**: Shared `/api/cli/*` and `/cli-login` endpoints sync watch progress between web and `npx nyanime-cli`.

---

## Local Development

### Prerequisites

- **Node.js** `20.19+` or `22+`
- **npm**
- **Firebase** project (optional — guest library and playback work locally without it)

### Setup

```bash
git clone https://github.com/AnjishnuSengupta/nyanime.git
cd nyanime

npm install
cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000`.

### Build & Production Commands

```bash
# Type-check
./node_modules/.bin/tsc --noEmit

# Standard Next.js standalone build & server
npm run build
npm run start

# Edge Worker builds & deploys
npm run build:cf
npm run deploy:cf
npx wrangler deploy -c workers/watch-party/wrangler.jsonc
npx wrangler deploy -c workers/stream-proxy/wrangler.jsonc

# Test suites (unit, Durable Object lifecycle, multi-browser E2E)
node --test tests/watch-party/do-worker.test.mjs
node --test tests/watch-party/e2e.test.mjs
```

### Environment Variables

See [`.env.example`](.env.example) for all supported keys:

```env
NEXT_PUBLIC_SITE_URL=https://www.nyanime.qd.je

# Firebase Web SDK
NEXT_PUBLIC_FIREBASE_API_KEY=your_api_key
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=your_project.firebaseapp.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=your_project_id
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=your_project.appspot.com
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
NEXT_PUBLIC_FIREBASE_APP_ID=your_app_id

# Server Integrations
FIREBASE_SERVICE_ACCOUNT={"type":"service_account",...}
JIMAKU_API_TOKEN=your_jimaku_token
```

---

## Tech Stack

| Layer | Technologies |
|:------|:-------------|
| **Framework** | Next.js 16 (App Router, Turbopack), React 19, TypeScript 5 |
| **Styling & Motion** | Tailwind CSS v4, Motion (`motion/react`), GSAP (`ScrollTrigger`), Lenis, Lucide Icons |
| **Streaming & Media** | `hls.js`, Multi-provider resolvers (Anikoto, MegaPlay, ZokoAnime, JustAnime, Shiro, etc.), `/stream` proxy, AniSkip API, `jimaku.cc` |
| **Edge Runtime & Sync** | Cloudflare Workers, SQLite Durable Objects (WebSocket Hibernation), `@opennextjs/cloudflare`, Custom Edge Stream Proxy |
| **Data & Auth** | AniList GraphQL, AniZip & Jikan fallbacks, SWR, Firebase Auth 13, Cloud Firestore, Firebase Admin SDK 14 |

---

## ⭐ Star History

<div align="center">

<a href="https://www.star-history.com/?repos=AnjishnuSengupta%2Fnyanime&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=AnjishnuSengupta/nyanime&type=date&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=AnjishnuSengupta/nyanime&type=date&legend=top-left" />
   <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=AnjishnuSengupta/nyanime&type=date&legend=top-left" />
 </picture>
</a>

</div>

---

## Credits & Thanks

<div align="center">

| | |
|:-:|:-:|
| 🖥️ **Providers & CLI** | [ny-cli](https://github.com/AnjishnuSengupta/ny-cli), [Teramoto669/anikoto-API](https://github.com/Teramoto669/anikoto-API), [anime-sdk](https://github.com/hexxt-git/anime-sdk) |
| ⏭️ **Skip Timings & Subtitles** | [AniSkip](https://aniskip.com), [jimaku.cc](https://jimaku.cc) |
| 🎞️ **Metadata APIs** | [AniList GraphQL](https://anilist.co), [Jikan (MyAnimeList)](https://jikan.moe), [AniZip](https://ani.zip) |

</div>

---

## 📜 License

<div align="center">

This project is licensed under the **MIT License**.

Use freely. Give credit. Build cool things.

</div>

---

<div align="center">

### ⚠️ Disclaimer

<samp>
This is an educational project. No video content is hosted on our servers.<br/>
All streams are sourced from public torrent trackers and third-party providers. Use responsibly.
</samp>

<br/><br/>

<samp>

*"In a world full of filler episodes, be the main arc."* ✦

</samp>

<br/>

**Made by [Anjishnu](https://github.com/AnjishnuSengupta)**

<br/>

<a href="https://www.instagram.com/anjishnu.prolly" target="_blank" rel="noopener noreferrer">
  <img src="public/instagram-badge.svg" alt="Follow @anjishnu.prolly on Instagram" height="44" />
</a>

<br/><br/>

⭐ Star this repo if you found it useful!

</div>
