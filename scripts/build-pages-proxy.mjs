import fs from 'node:fs'
import path from 'node:path'

const outDir = path.join(process.cwd(), '.pages-dist')
fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

// Copy static public assets so Pages CDN serves icons, GIFs, SVGs, and sw.js directly at 0ms CPU
const publicDir = path.join(process.cwd(), 'public')
if (fs.existsSync(publicDir)) {
  fs.cpSync(publicDir, outDir, { recursive: true })
}

// Exclude static public files and static build chunks from invoking _worker.js
const routesConfig = {
  version: 1,
  include: ['/*'],
  exclude: [
    '/_next/static/*',
    '/screenshots/*',
    '/icon*',
    '/apple-icon*',
    '/favicon.ico',
    '/og-image.png',
    '/placeholder*',
    '/manifest.webmanifest',
    '/sw.js',
    '/instagram-badge.svg',
    '/robots.txt',
    '/sitemap.xml',
  ],
}
fs.writeFileSync(path.join(outDir, '_routes.json'), JSON.stringify(routesConfig, null, 2), 'utf8')

// Thin Cloudflare Pages router (<0.4ms CPU):
// - Static assets excluded via _routes.json (0 Worker invocations)
// - caches.default Edge Cache for HTML & public GET APIs (cuts SSR/API invocations & DB hits)
// - apex nyanime.qd.je -> https://www.nyanime.qd.je (308 redirect)
// - /stream* fallback -> direct 307 redirect to multi-cloud pool (zero 2x Worker chains)
const workerSource = `const DEFAULT_VERCEL_ORIGIN = 'https://nyanime-v2.vercel.app';
const DEFAULT_RENDER_ORIGIN = 'https://nyanime-5nwv.onrender.com';
const DEFAULT_STREAM_ORIGIN = 'https://nyanime-stream-edge.anjishnusengupta947.workers.dev';
const DEFAULT_PARTY_ORIGIN = 'https://nyanime-watch-party.anjishnusengupta947.workers.dev';
const STATIC_ASSET_RE = /^\\/(?:screenshots\\/|sw\\.js$|manifest\\.webmanifest$|og-image\\.png$|instagram-badge\\.svg$|placeholder[-a-z]*\\.(?:jpg|png|svg)$|icon[^/]*\\.png$|icon\\.svg$|apple-icon\\.png$|favicon\\.ico$)/;
const PUBLIC_API_CACHE_RE = /^\\/(?:api\\/(?:github-stars|media|browse|anime\\/\\d+\\/(?:episodes|skip-times))|robots\\.txt$|sitemap\\.xml$)/;
const PUBLIC_HTML_CACHE_RE = /^\\/(?:$|schedule$|faq$|privacy$|terms$|party$|anime\\/\\d+$)/;

function forwardHeaders(srcHeaders, publicHost) {
  const headers = new Headers(srcHeaders);
  headers.delete('host');
  headers.delete('cf-connecting-ip');
  headers.delete('cf-ipcountry');
  headers.delete('cf-ray');
  headers.delete('cf-visitor');
  headers.set('x-forwarded-host', publicHost);
  headers.set('x-forwarded-proto', 'https');
  return headers;
}

export default {
  async fetch(request, env, ctx) {
    const reqUrl = new URL(request.url);
    if (reqUrl.hostname === 'nyanime.qd.je') {
      return Response.redirect('https://www.nyanime.qd.je' + reqUrl.pathname + reqUrl.search, 308);
    }

    const vercelOrigin = (env.VERCEL_ORIGIN || DEFAULT_VERCEL_ORIGIN).replace(/\\/+$/, '');
    const renderOrigin = (env.RENDER_ORIGIN || DEFAULT_RENDER_ORIGIN).replace(/\\/+$/, '');
    const streamOrigin = (env.STREAM_ORIGIN || DEFAULT_STREAM_ORIGIN).replace(/\\/+$/, '');
    const partyOrigin = (env.PARTY_ORIGIN || DEFAULT_PARTY_ORIGIN).replace(/\\/+$/, '');

    if (reqUrl.pathname === '/party-api' || reqUrl.pathname.startsWith('/party-api/')) {
      const strippedPath = reqUrl.pathname.slice('/party-api'.length) || '/';
      const partyTarget = partyOrigin + strippedPath + reqUrl.search;
      const isWs = (request.headers.get('upgrade') || '').toLowerCase() === 'websocket';
      try {
        if (isWs) {
          return await fetch(partyTarget, { headers: request.headers });
        }
        return await fetch(partyTarget, {
          method: request.method,
          headers: forwardHeaders(request.headers, reqUrl.host),
          body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
        });
      } catch {
        return Response.json({ error: 'Watch party edge unreachable' }, { status: 502 });
      }
    }

    if (reqUrl.pathname === '/stream' || reqUrl.pathname.startsWith('/stream/')) {
      // Offload legacy same-origin /stream hits to Vercel (subtitles/vtt or even hash) or Render via 307
      const rawStreamTarget = reqUrl.searchParams.get('url') || '';
      const isSubtitle = /\\.(?:vtt|srt)(?:\\?|$)/i.test(rawStreamTarget);
      const targetBase = isSubtitle || rawStreamTarget.length % 2 === 0 ? vercelOrigin : renderOrigin;
      return Response.redirect(targetBase + reqUrl.pathname + reqUrl.search, 307);
    }

    if (env.ASSETS && STATIC_ASSET_RE.test(reqUrl.pathname) && (request.method === 'GET' || request.method === 'HEAD')) {
      const assetRes = await env.ASSETS.fetch(request);
      if (assetRes.status !== 404) return assetRes;
    }

    const isGet = request.method === 'GET';
    const isImmutable = reqUrl.pathname.startsWith('/_next/static/');
    const hasActionHeader = request.headers.has('next-action');
    const isRscPrefetch = request.headers.has('rsc') || reqUrl.searchParams.has('_rsc');

    const cacheTtl = isImmutable
      ? 31536000
      : isGet && PUBLIC_API_CACHE_RE.test(reqUrl.pathname)
      ? 180
      : isGet && !hasActionHeader && !request.headers.has('authorization') && PUBLIC_HTML_CACHE_RE.test(reqUrl.pathname)
      ? 120
      : 0;

    const edgeCache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
    const rscVariant = isRscPrefetch ? (reqUrl.search ? '&' : '?') + '_cf_rsc=1' : '';
    const cacheKey = cacheTtl > 0 ? new Request(reqUrl.origin + reqUrl.pathname + reqUrl.search + rscVariant, { method: 'GET' }) : null;

    if (edgeCache && cacheKey) {
      const hit = await edgeCache.match(cacheKey);
      if (hit) return hit;
    }

    try {
      const target = vercelOrigin + reqUrl.pathname + reqUrl.search;
      let cfCache;
      if (cacheTtl > 0) {
        cfCache = { cacheEverything: true, cacheTtlByStatus: { '200-299': cacheTtl } };
      }

      const upstream = await fetch(target, {
        method: request.method,
        headers: forwardHeaders(request.headers, reqUrl.host),
        body: isGet || request.method === 'HEAD' ? undefined : request.body,
        redirect: 'manual',
        ...(cfCache ? { cf: cfCache } : {}),
      });

      if (upstream.status >= 502 && env.NYANIME_WORKER) {
        return env.NYANIME_WORKER.fetch(request);
      }

      const loc = upstream.headers.get('location');
      if (loc && loc.startsWith(vercelOrigin)) {
        const patched = new Headers(upstream.headers);
        patched.set('location', reqUrl.origin + loc.slice(vercelOrigin.length));
        return new Response(upstream.body, {
          status: upstream.status,
          statusText: upstream.statusText,
          headers: patched,
        });
      }

      if (edgeCache && cacheKey && upstream.status === 200) {
        const cachedHeaders = new Headers(upstream.headers);
        cachedHeaders.set('Cache-Control', 'public, max-age=' + cacheTtl);
        const cloneForCache = new Response(upstream.clone().body, {
          status: upstream.status,
          statusText: upstream.statusText,
          headers: cachedHeaders,
        });
        if (ctx && typeof ctx.waitUntil === 'function') {
          ctx.waitUntil(edgeCache.put(cacheKey, cloneForCache));
        }
      }

      return upstream;
    } catch {
      if (env.NYANIME_WORKER) return env.NYANIME_WORKER.fetch(request);
      return new Response('Upstream origin unreachable', { status: 502 });
    }
  },
};
`;

fs.writeFileSync(path.join(outDir, '_worker.js'), workerSource, 'utf8')

// Fail-open static SPA shell (served at 0 Worker invocations if Cloudflare Workers daily limit is exceeded
// while deployment_configs.fail_open === true). Keeps /, /browse, /anime/:id, and /watch/:id/:ep
// functional using Vercel, Render, AniList, and Kitsu directly from the browser.
const failOpenHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>NyAnime</title>
  <link rel="icon" href="/favicon.ico" />
  <style>
    :root { color-scheme: dark; --bg: #0d1014; --card: #151a22; --border: #27303d; --text: #f1efe9; --muted: #98a2b3; --accent: #5b8cff; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: var(--bg); color: var(--text); min-height: 100vh; }
    header { position: sticky; top: 0; z-index: 20; backdrop-filter: blur(12px); background: rgba(13,16,20,0.88); border-bottom: 1px solid var(--border); padding: 12px 20px; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 800; font-size: 18px; color: var(--text); text-decoration: none; letter-spacing: -0.02em; }
    .brand em { font-style: normal; color: var(--accent); }
    .controls { display: flex; flex: 1; max-width: 520px; gap: 8px; align-items: center; }
    input { flex: 1; padding: 9px 12px; border-radius: 8px; border: 1px solid var(--border); background: var(--card); color: var(--text); font-size: 14px; outline: none; }
    input:focus { border-color: var(--accent); }
    button, .btn { padding: 8px 14px; border-radius: 8px; border: 1px solid var(--border); background: var(--card); color: var(--text); font-size: 13px; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; }
    button.primary, .btn.primary { background: var(--accent); border-color: var(--accent); color: #08101c; font-weight: 600; }
    main { max-width: 1280px; margin: 0 auto; padding: 24px 20px 64px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(165px, 1fr)); gap: 16px; }
    .card { display: flex; flex-direction: column; gap: 8px; text-decoration: none; color: inherit; cursor: pointer; }
    .poster { aspect-ratio: 2/3; border-radius: 8px; overflow: hidden; background: var(--card); border: 1px solid var(--border); }
    .poster img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .title { font-size: 14px; font-weight: 600; line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .meta { font-size: 12px; color: var(--muted); }
    .player-wrap { border-radius: 12px; overflow: hidden; border: 1px solid var(--border); background: #000; aspect-ratio: 16/9; max-height: 74vh; width: 100%; }
    video, iframe { width: 100%; height: 100%; border: 0; display: block; }
    .ep-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr)); gap: 8px; margin-top: 16px; }
    .row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-top: 14px; }
    h1 { font-size: 24px; margin: 0 0 12px; }
    h2 { font-size: 18px; margin: 24px 0 14px; }
  </style>
</head>
<body>
  <header>
    <a href="/" class="brand" id="home-link">
      <span><em>Ny</em>Anime</span>
      <span style="font-size:13px;font-weight:400;color:var(--muted)" lang="ja">ネコアニメ</span>
    </a>
    <form class="controls" id="search-form">
      <input id="search-input" type="search" placeholder="Search anime..." />
      <button type="submit" class="primary">Search</button>
    </form>
  </header>
  <main id="app">
    <div id="content"><p class="meta">Loading catalog...</p></div>
  </main>
  <script>
    (function () {
      var VERCEL = 'https://nyanime-v2.vercel.app';
      var RENDER = 'https://nyanime-5nwv.onrender.com';
      var ANILIST = 'https://graphql.anilist.co';
      var path = window.location.pathname || '/';
      var params = new URLSearchParams(window.location.search || '');

      var content = document.getElementById('content');
      var hlsScriptLoaded = false;

      function esc(str) {
        return String(str || '').replace(/[&<>"']/g, function (c) {
          return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
        });
      }

      async function queryAniList(query, variables) {
        var r = await fetch(ANILIST, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ query: query, variables: variables || {} })
        });
        if (!r.ok) throw new Error('AniList HTTP ' + r.status);
        var j = await r.json();
        return j.data || {};
      }

      async function fetchBrowse(q) {
        try {
          var url = VERCEL + '/api/browse' + (q ? '?q=' + encodeURIComponent(q) : '?sort=trending');
          var r = await fetch(url);
          if (r.ok) {
            var d = await r.json();
            if (Array.isArray(d.media) && d.media.length) return d.media;
          }
        } catch (e) {}
        var gql = q
          ? 'query($q:String){Page(perPage:24){media(type:ANIME,search:$q,sort:[SEARCH_MATCH],isAdult:false){id idMal title{english romaji} coverImage{large} episodes seasonYear averageScore}}}'
          : 'query{Page(perPage:24){media(type:ANIME,sort:[TRENDING_DESC],isAdult:false){id idMal title{english romaji} coverImage{large} episodes seasonYear averageScore}}}';
        var data = await queryAniList(gql, q ? { q: q } : {});
        return (data.Page && data.Page.media) || [];
      }

      function renderCards(items, heading) {
        var html = '<h2>' + esc(heading) + '</h2><div class="grid">';
        for (var i = 0; i < items.length; i++) {
          var m = items[i];
          var t = (m.title && (m.title.english || m.title.romaji)) || m.title || 'Unknown';
          var img = (m.coverImage && (m.coverImage.extraLarge || m.coverImage.large)) || m.image || '/placeholder.svg';
          var score = m.averageScore ? (m.averageScore / 10).toFixed(1) : (m.rating || '—');
          var yr = m.seasonYear || m.year || '';
          html += '<a class="card" href="/anime/' + esc(m.id) + '">'
            + '<div class="poster"><img loading="lazy" src="' + esc(img) + '" alt="' + esc(t) + '" /></div>'
            + '<div class="title">' + esc(t) + '</div>'
            + '<div class="meta">★ ' + esc(score) + (yr ? ' · ' + esc(yr) : '') + '</div>'
            + '</a>';
        }
        html += '</div>';
        content.innerHTML = html;
      }

      async function renderHomeOrBrowse(q) {
        content.innerHTML = '<p class="meta">Loading catalog...</p>';
        try {
          var items = await fetchBrowse(q);
          renderCards(items, q ? 'Search: ' + q : 'Trending Anime');
        } catch (err) {
          content.innerHTML = '<p class="meta">Unable to load catalog right now. Please refresh in a moment.</p>';
        }
      }

      async function resolveEpisodeTotal(id, m) {
        if (m && m.episodes && m.episodes > 0) return m.episodes;
        var nextEp = m && m.nextAiringEpisode && m.nextAiringEpisode.episode ? m.nextAiringEpisode.episode : 0;
        var sched = (m && m.airingSchedule && Array.isArray(m.airingSchedule.nodes)) ? m.airingSchedule.nodes : [];
        var maxSched = 0;
        for (var si = 0; si < sched.length; si++) {
          if (sched[si] && sched[si].episode > maxSched) maxSched = sched[si].episode;
        }
        if (nextEp > 0 || maxSched > 0) return Math.max(nextEp, maxSched);
        try {
          var er = await fetch(VERCEL + '/api/anime/' + encodeURIComponent(id) + '/episodes');
          if (er.ok) {
            var ej = await er.json();
            if (Array.isArray(ej.episodes) && ej.episodes.length) return ej.episodes.length;
          }
        } catch (e) {}
        try {
          var az = await fetch('https://api.ani.zip/mappings?anilist_id=' + encodeURIComponent(id)).then(function (r) { return r.ok ? r.json() : null; });
          if (az && az.episodeCount) return az.episodeCount;
        } catch (e) {}
        return 0;
      }

      async function renderDetail(id) {
        content.innerHTML = '<p class="meta">Loading anime details...</p>';
        try {
          var d = await queryAniList('query($id:Int){Media(id:$id,type:ANIME){id idMal title{english romaji native} coverImage{large} description(asHtml:false) episodes status seasonYear nextAiringEpisode{episode airingAt} airingSchedule(perPage:50){nodes{episode airingAt}}}}', { id: Number(id) });
          var m = d.Media;
          if (!m) throw new Error('Not found');
          var t = (m.title && (m.title.english || m.title.romaji)) || 'Anime #' + id;
          document.title = t + ' · NyAnime';
          var count = await resolveEpisodeTotal(id, m);
          var html = '<h1>' + esc(t) + '</h1><p class="meta">' + esc(m.status || '') + (m.seasonYear ? ' · ' + esc(m.seasonYear) : '') + (count ? ' · ' + count + ' episodes' : '') + '</p>'
            + '<p style="max-width:780px;line-height:1.55;color:var(--muted)">' + esc(m.description || '') + '</p>'
            + '<h2>Episodes</h2>';
          if (count > 0) {
            html += '<div class="ep-grid">';
            for (var ep = 1; ep <= Math.min(count, 2000); ep++) {
              html += '<a class="btn" href="/watch/' + esc(id) + '/' + ep + '">EP ' + ep + '</a>';
            }
            html += '</div>';
          } else {
            html += '<p class="meta">No episodes listed yet. Check back once it starts airing.</p>';
          }
          content.innerHTML = html;
        } catch (err) {
          renderHomeOrBrowse('');
        }
      }

      function ensureHls() {
        if (hlsScriptLoaded || window.Hls) return Promise.resolve();
        return new Promise(function (resolve, reject) {
          var s = document.createElement('script');
          s.src = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js';
          s.onload = function () { hlsScriptLoaded = true; resolve(); };
          s.onerror = reject;
          document.head.appendChild(s);
        });
      }

      async function renderWatch(id, ep, audio) {
        audio = audio === 'dub' ? 'dub' : 'sub';
        var epNum = Math.max(1, parseInt(ep, 10) || 1);
        content.innerHTML = '<div class="row" style="margin-top:0;margin-bottom:10px">'
          + '<a class="btn" href="/anime/' + esc(id) + '">← Details</a>'
          + (epNum > 1 ? '<a class="btn" href="/watch/' + esc(id) + '/' + (epNum - 1) + '">‹ EP ' + (epNum - 1) + '</a>' : '')
          + '<a class="btn" href="/watch/' + esc(id) + '/' + (epNum + 1) + '">EP ' + (epNum + 1) + ' ›</a>'
          + '<button type="button" id="btn-sub" class="' + (audio === 'sub' ? 'primary' : '') + '">Sub</button>'
          + '<button type="button" id="btn-dub" class="' + (audio === 'dub' ? 'primary' : '') + '">Dub</button>'
          + '</div>'
          + '<h1 id="watch-title">Episode ' + esc(epNum) + '</h1>'
          + '<div class="player-wrap" id="stage"><p style="padding:20px;color:#98a2b3">Loading player...</p></div>'
          + '<div class="row" id="srv-row"></div>';

        document.getElementById('btn-sub').onclick = function () { renderWatch(id, epNum, 'sub'); };
        document.getElementById('btn-dub').onclick = function () { renderWatch(id, epNum, 'dub'); };

        var stage = document.getElementById('stage');
        var srvRow = document.getElementById('srv-row');
        var meta = null;
        try {
          var md = await queryAniList('query($id:Int){Media(id:$id,type:ANIME){id idMal title{english romaji} episodes}}', { id: Number(id) });
          meta = md.Media || null;
          if (meta && meta.title) {
            var animeTitle = meta.title.english || meta.title.romaji || '';
            if (animeTitle) document.getElementById('watch-title').textContent = animeTitle + ' — EP ' + epNum;
          }
        } catch (e) {}

        var qs = 'episode=' + encodeURIComponent(epNum) + '&audio=' + encodeURIComponent(audio);
        if (meta && meta.idMal) qs += '&malId=' + encodeURIComponent(meta.idMal);
        if (meta && meta.title && meta.title.english) qs += '&titleEn=' + encodeURIComponent(meta.title.english);
        if (meta && meta.title && meta.title.romaji) qs += '&titleRo=' + encodeURIComponent(meta.title.romaji);
        if (meta && meta.episodes) qs += '&totalEpisodes=' + encodeURIComponent(meta.episodes);

        var sources = [];
        var endpoints = [
          VERCEL + '/api/anime/' + encodeURIComponent(id) + '/playback?' + qs,
          RENDER + '/api/anime/' + encodeURIComponent(id) + '/playback?' + qs
        ];
        function encHeaders(h) {
          if (!h || typeof h !== 'object' || !Object.keys(h).length) return '';
          try {
            var bytes = new TextEncoder().encode(JSON.stringify(h));
            var bin = '';
            for (var bi = 0; bi < bytes.length; bi++) bin += String.fromCharCode(bytes[bi]);
            return btoa(bin).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
          } catch (e) { return ''; }
        }
        function absProxyUrl(raw, headers, origin) {
          var u = String(raw || '');
          if (!u) return '';
          if (u.startsWith('/stream?')) return origin + u;
          if (u.startsWith('/')) return origin + u;
          if (u.indexOf('/stream?url=') !== -1) {
            try {
              var p = new URL(u, VERCEL);
              var inner = p.searchParams.get('url');
              var h = p.searchParams.get('h');
              if (inner) return origin + '/stream?url=' + encodeURIComponent(inner) + (h ? '&h=' + encodeURIComponent(h) : '');
            } catch (e) {}
            return u;
          }
          var hParam = encHeaders(headers);
          return origin + '/stream?url=' + encodeURIComponent(u) + (hParam ? '&h=' + hParam : '');
        }
        for (var i = 0; i < endpoints.length; i++) {
          try {
            var r = await fetch(endpoints[i]);
            if (r.ok) {
              var j = await r.json();
              if (Array.isArray(j.sources) && j.sources.length) {
                var primaryOrigin = i === 0 ? VERCEL : RENDER;
                var backupOrigin = i === 0 ? RENDER : VERCEL;
                var rootSubs = Array.isArray(j.tracks) ? j.tracks : (j.tracks && Array.isArray(j.tracks.tracks) ? j.tracks.tracks : []);
                j.sources.forEach(function (s, idx) {
                  var u = String(s.url || '');
                  var rawTracks = []
                    .concat(Array.isArray(s.tracks) ? s.tracks : [])
                    .concat(Array.isArray(s.subtitleTracks) ? s.subtitleTracks : [])
                    .concat(rootSubs);
                  var vttTracks = rawTracks
                    .filter(function (t) { return t && (t.url || t.file) && String(t.url || t.file).indexOf('.vtt') !== -1; })
                    .map(function (t) {
                      return { lang: t.lang || t.label || 'English', url: absProxyUrl(t.url || t.file, s.headers, primaryOrigin) };
                    });
                  if (s.type === 'embed') {
                    sources.push({ url: u, type: 'embed', label: s.quality || s.providerName || ('Server ' + (idx + 1)), tracks: [] });
                  } else {
                    var label = s.quality || s.providerName || ('Server ' + (idx + 1));
                    sources.push({ url: absProxyUrl(u, s.headers, primaryOrigin), type: s.type || (s.isM3U8 ? 'hls' : 'mp4'), label: label, tracks: vttTracks });
                    sources.push({ url: absProxyUrl(u, s.headers, backupOrigin), type: s.type || (s.isM3U8 ? 'hls' : 'mp4'), label: label + ' (Backup)', tracks: vttTracks, hidden: true });
                  }
                });
                break;
              }
            }
          } catch (e) {}
        }
        if (!sources.length) {
          stage.innerHTML = '<div style="padding:24px;color:var(--muted)">No working stream found for this episode. Try switching Sub/Dub or another episode.</div>';
          return;
        }
        var currentIdx = 0;
        var activeHls = null;
        async function playSrc(idx) {
          currentIdx = idx;
          var src = sources[idx];
          if (!src) {
            stage.innerHTML = '<div style="padding:24px;color:var(--muted)">All servers exhausted. Retry or switch Sub/Dub.</div>';
            return;
          }
          var btns = srvRow.querySelectorAll('button');
          for (var bIdx = 0; bIdx < btns.length; bIdx++) {
            var btnIdx = Number(btns[bIdx].getAttribute('data-src-idx'));
            btns[bIdx].className = (btnIdx === idx || btnIdx === idx - 1 && src.hidden) ? 'primary' : '';
          }
          if (activeHls) { activeHls.destroy(); activeHls = null; }
          if (src.type === 'embed') {
            stage.innerHTML = '<iframe src="' + esc(src.url) + '" sandbox="allow-scripts allow-same-origin allow-forms allow-presentation" allowfullscreen></iframe>';
            return;
          }
          var tracksHtml = '';
          for (var tIdx = 0; tIdx < (src.tracks || []).length; tIdx++) {
            var tr = src.tracks[tIdx];
            tracksHtml += '<track kind="subtitles" label="' + esc(tr.lang) + '" src="' + esc(tr.url) + '"' + (tIdx === 0 ? ' default' : '') + ' />';
          }
          stage.innerHTML = '<video id="vid" controls autoplay playsinline crossorigin="anonymous">' + tracksHtml + '</video>';
          var vid = document.getElementById('vid');
          if (src.type === 'hls' || src.url.indexOf('.m3u8') !== -1) {
            await ensureHls().catch(function () {});
            if (window.Hls && window.Hls.isSupported()) {
              var hls = new window.Hls({
                maxBufferLength: 24,
                maxMaxBufferLength: 60,
                maxBufferSize: 80 * 1000 * 1000,
                backBufferLength: 20,
                abrEwmaDefaultEstimate: 1100000,
                abrBandWidthFactor: 0.7,
                abrBandWidthUpFactor: 0.55,
                fragLoadingTimeOut: 12000,
                fragLoadingMaxRetry: 3,
                fragLoadingRetryDelay: 400
              });
              activeHls = hls;
              var stallCount = 0;
              hls.on(window.Hls.Events.FRAG_BUFFERED, function () { stallCount = 0; });
              hls.on(window.Hls.Events.ERROR, function (_ev, data) {
                if (data && !data.fatal && data.details === 'bufferStalledError') {
                  stallCount += 1;
                  if (stallCount >= 2 && hls.currentLevel > 0) hls.nextLevel = hls.currentLevel - 1;
                  if (stallCount >= 5) playSrc(currentIdx + 1);
                  return;
                }
                if (data && data.fatal) playSrc(currentIdx + 1);
              });
              hls.loadSource(src.url);
              hls.attachMedia(vid);
              return;
            }
          }
          vid.onerror = function () { playSrc(currentIdx + 1); };
          vid.src = src.url;
        }
        sources.forEach(function (s, idx) {
          if (s.hidden) return;
          var b = document.createElement('button');
          b.setAttribute('data-src-idx', String(idx));
          b.textContent = s.label;
          b.onclick = function () { playSrc(idx); };
          srvRow.appendChild(b);
        });
        playSrc(0);
      }

      document.getElementById('search-form').addEventListener('submit', function (e) {
        e.preventDefault();
        var q = document.getElementById('search-input').value.trim();
        renderHomeOrBrowse(q);
      });

      var watchMatch = path.match(/^\\/watch\\/(\\d+)\\/(\\d+)/);
      var detailMatch = path.match(/^\\/anime\\/(\\d+)/);
      if (watchMatch) renderWatch(watchMatch[1], watchMatch[2]);
      else if (detailMatch) renderDetail(detailMatch[1]);
      else renderHomeOrBrowse(params.get('q') || '');
    })();
  </script>
</body>
</html>
`;
fs.writeFileSync(path.join(outDir, 'index.html'), failOpenHtml, 'utf8')
fs.writeFileSync(path.join(outDir, '404.html'), failOpenHtml, 'utf8')
console.log('Generated Cloudflare Pages edge-to-Vercel router and fail-open shell in .pages-dist/')
