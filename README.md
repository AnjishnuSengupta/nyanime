<div align="center">

<img src="public/og-image.png" alt="NyAnime Light Table Spotlight" width="100%" />

<br/><br/>

# NyAnime

<samp>ネコアニメ — Ad-Free Anime on the Light Table</samp>

<br/>

[![Live](https://img.shields.io/badge/Live-www.nyanime.qd.je-5B8CFF?style=flat-square&logo=cloudflare&logoColor=white)](https://www.nyanime.qd.je)
[![Next.js](https://img.shields.io/badge/Next.js-16-0D1014?style=flat-square&logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![Cloudflare Workers](https://img.shields.io/badge/Edge-Cloudflare%20Workers-F38020?style=flat-square&logo=cloudflareworkers&logoColor=white)](https://workers.cloudflare.com/)
[![License](https://img.shields.io/badge/License-MIT-ECE8DF?style=flat-square&labelColor=161B22)](LICENSE)
[![Stars](https://img.shields.io/github/stars/AnjishnuSengupta/nyanime?style=flat-square&color=5B8CFF&logo=github)](https://github.com/AnjishnuSengupta/nyanime/stargazers)

<br/>

**[Launch App →](https://www.nyanime.qd.je)** &nbsp;·&nbsp;
**[Cloudflare Pages →](https://nyanime-v2.pages.dev)** &nbsp;·&nbsp;
**[Architecture →](ARCHITECTURE.md)** &nbsp;·&nbsp;
**[NY-CLI →](https://github.com/AnjishnuSengupta/ny-cli)** &nbsp;·&nbsp;
**[Legacy v3 Archive →](https://old.nyanime.qd.je)**

</div>

<br/>

NyAnime v4 (`main-v2`, default branch) is a ground-up rebuild on **Next.js 16 App Router**, **React 19**, and **`@opennextjs/cloudflare`**. Inspired by traditional cel-animation light tables, it replaces the legacy v3 Vite/Express SPA with tactile dark ink (`#0D1014`) and warm paper (`#F1EFE9`) surfaces, multi-provider HLS playback, crowd-sourced skip timings, Cloud Firestore discussions, and terminal watch sync.

---

## Live Deployments

| Release | Branch | URL | Infrastructure |
|:--------|:-------|:----|:---------------|
| **NyAnime v4 (Current)** | [`main-v2`](https://github.com/AnjishnuSengupta/nyanime/tree/main-v2) *(Default)* | **[www.nyanime.qd.je](https://www.nyanime.qd.je)** | Cloudflare Pages (`nyanime-v2.pages.dev`) → `NYANIME_WORKER` binding → OpenNext Worker |
| **NyAnime v4 (Worker Mirror)** | `main-v2` | **[nyanime.qzz.io](https://nyanime.qzz.io)** | Cloudflare Worker Custom Domain |
| **NyAnime v3 (Legacy Archive)** | [`main`](https://github.com/AnjishnuSengupta/nyanime/tree/main) | **[old.nyanime.qd.je](https://old.nyanime.qd.je)** | Legacy Cloudflare Pages + Render backend |

---

## Interface Showcase

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="public/screenshots/player.png" alt="NyAnime Theater HLS Player with AniSkip and Multi-Server Switching" width="100%" />
      <br/>
      <sub><b>Theater HLS Player</b> — Multi-server failover (HLS + Anikoto + Torrent), AniSkip OP/ED markers, WebVTT subtitles, and Exposure Sheet episode drawer.</sub>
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
      <sub><b>Light Table Theme &amp; Character Avatars</b> — Switchable warm paper light mode (`#F1EFE9`), playback/alert controls, and 23 curated anime character avatars synced to Firestore.</sub>
    </td>
  </tr>
</table>

---

## Architecture & Capabilities

### Streaming & Proxy Engine

- **Tiered Multi-Provider Extraction**: Resolves direct HLS/MP4 streams concurrently across **ZokoAnime**, **MegaPlay** (SubtleCrypto AES-256-CBC decryption via `/stream/ani/*`), **Anikoto** (`anikototv.to` / `anikotoapi.site` HLS + direct `Anikoto` iframe server), **JustAnime**, **Shiro**, **Shonen**, **HiAnime**, **KickAssAnime**, and **AnimeHeaven**, plus **VidSrc** embed fallback and a separate opt-in **Torrent** server.
- **Zero-Copy Edge `/stream` Proxy**: Streams Web `ReadableStream` responses directly on Cloudflare Workers with `cf` segment caching, disguising/normalizing binary MIME types (`video/mp2t`, `video/mp4`, `video/iso.segment`), `Accept-Ranges` byte seeking, and strict SSRF + DNS-rebinding guards.
- **Tuned `hls.js` Playback**: Proactive next-fragment prefetching (`startFragPrefetch`), 60s–180s adaptive buffering, non-fatal stall recovery, and position preservation when switching servers mid-episode.
- **Crowd-Sourced AniSkip Timings**: Per-anime, per-episode OP/ED skip windows fetched from `/api/anime/[anilistId]/skip-times` (`api.aniskip.com`) matched against actual video duration.
- **First-Party Artwork Fallback**: Same-origin `/api/media` image proxy and `jimaku.cc` + provider WebVTT subtitle merging.

### Community, Sync & UX

- **Real-Time Firestore Comments**: Publicly readable top-level comment streams (`comments/{animeId}/items`), threaded replies, optimistic likes, and owner deletion enforced by `firestore.rules` and composite indexes.
- **23 Curated Anime Character Avatars**: Select from verified MyAnimeList character portraits (`Naruto`, `Goku`, `Luffy`, `Levi`, `Rem`, etc.) synced directly to Firestore user documents and comment threads.
- **Hybrid Auth & Local-First Library**: Email/password, Google OAuth, password reset flows, plus instant local persistence for Watchlist (`Watching`, `Plan`, `Completed`), Favorites, History, and Airing Notifications.
- **3D Cel Stack Spotlight & Themes**: Multi-plane pointer/gyroscope 3D parallax hero, Light/Dark table switcher, random shuffle riffle, mobile bottom thumb dock, and installable PWA (`sw.js`).
- **Terminal Companion (`NY-CLI`)**: Shared `/api/cli/*` and `/cli-login` endpoints keep watch history and playback synced between web and terminal (`npx nyanime-cli`).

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

### Build & Cloudflare Deployment

```bash
# Type-check
./node_modules/.bin/tsc --noEmit

# Standard Next.js standalone build & server
npm run build
npm run start

# Cloudflare Workers build & deploy (@opennextjs/cloudflare)
npm run build:cf
npm run deploy:cf

# Generate Cloudflare Pages proxy bundle
npm run build:pages-proxy
```

### Environment Variables

See [`.env.example`](.env.example) for the complete list:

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
| **Streaming & Media** | `hls.js`, Tier 1/2 providers (Anikoto, MegaPlay, ZokoAnime, JustAnime, Shiro, etc.), `/stream` edge proxy, AniSkip API, `jimaku.cc` |
| **Edge & Hosting** | Cloudflare Workers (`@opennextjs/cloudflare`), Cloudflare Pages Service Binding, Smart Placement |
| **Data & Auth** | AniList GraphQL, AniZip & Jikan fallbacks, SWR, Firebase Auth 13, Cloud Firestore, Firebase Admin SDK 14 |

---

## Credits

- **Providers & CLI**: [ny-cli](https://github.com/AnjishnuSengupta/ny-cli), [Teramoto669/anikoto-API](https://github.com/Teramoto669/anikoto-API), [anime-sdk](https://github.com/hexxt-git/anime-sdk)
- **Skip Timings & Subtitles**: [AniSkip](https://aniskip.com), [jimaku.cc](https://jimaku.cc)
- **Metadata**: [AniList](https://anilist.co), [Jikan](https://jikan.moe), [AniZip](https://ani.zip)

---

## License

Licensed under the **[MIT License](LICENSE)** by **[Anjishnu Sengupta](https://github.com/AnjishnuSengupta)**.
*Educational project — NyAnime hosts no media files on its own servers; all streams and subtitles are resolved on demand from external sources.*
