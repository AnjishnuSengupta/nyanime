import fs from 'node:fs'
import path from 'node:path'
import { buildPagesStatic } from './build-pages-static.mjs'

const root = process.cwd()
const staticOut = path.join(root, 'out')
const outDir = path.join(root, '.pages-dist')

// 1. Build pure static Next.js frontend into out/ (0 Worker invocations for all pages/assets)
buildPagesStatic()

// 2. Populate .pages-dist/ with static export + public files
fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
fs.cpSync(staticOut, outDir, { recursive: true })

const publicDir = path.join(root, 'public')
if (fs.existsSync(publicDir)) {
  fs.cpSync(publicDir, outDir, { recursive: true })
}

// 2b. Enrich static sitemap.xml with top trending/popular anime pages (graceful fallback if offline)
const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://www.nyanime.qd.je').replace(/\/+$/, '')
async function enrichSitemap() {
  const sitemapPath = path.join(outDir, 'sitemap.xml')
  if (!fs.existsSync(sitemapPath)) return
  try {
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        query: `query {
          trending: Page(perPage: 30) { media(type: ANIME, sort: TRENDING_DESC, isAdult: false) { id } }
          popular: Page(perPage: 30) { media(type: ANIME, sort: POPULARITY_DESC, isAdult: false) { id } }
        }`,
      }),
      signal: AbortSignal.timeout(6000),
    })
    if (!res.ok) return
    const json = await res.json()
    const ids = new Set()
    for (const m of [...(json?.data?.trending?.media || []), ...(json?.data?.popular?.media || [])]) {
      if (m?.id) ids.add(Number(m.id))
    }
    if (!ids.size) return
    const lastmod = new Date().toISOString().split('T')[0]
    const extraEntries = [...ids]
      .map((id) => `<url><loc>${SITE_URL}/anime/${id}</loc><lastmod>${lastmod}</lastmod></url>`)
      .join('\n')
    const current = fs.readFileSync(sitemapPath, 'utf8')
    if (current.includes('</urlset>')) {
      fs.writeFileSync(sitemapPath, current.replace('</urlset>', `${extraEntries}\n</urlset>`), 'utf8')
      console.log(`Enriched sitemap.xml with ${ids.size} trending/popular anime URLs`)
    }
  } catch {
    console.log('Sitemap AniList enrichment skipped (using base static sitemap.xml)')
  }
}
await enrichSitemap()

// 3. Native Cloudflare Pages edge rewrites (0 Worker invocations!) for dynamic frontend routes.
// Extensionless targets prevent Cloudflare pretty-URL 308 redirects, and named params ensure
// /watch/:id/:ep matches before /watch/:id.
const redirects = [
  '/anime/:id /anime/view 200',
  '/watch/:id/:ep /watch/episode 200',
  '/watch/:id /watch/redirect 200',
  '/party/:roomId /party/room 200',
].join('\n') + '\n'
fs.writeFileSync(path.join(outDir, '_redirects'), redirects, 'utf8')

// 4. Strictly scope _worker.js to BACKEND paths only.
// Every frontend page, dynamic route shell, /_next/static/* chunk, font, icon, image,
// robots.txt, and sitemap.xml is served directly by Cloudflare Pages Static CDN (unlimited, 0 Worker calls).
const routesConfig = {
  version: 1,
  include: [
    '/api/*',
    '/stream',
    '/stream/*',
    '/party-api',
    '/party-api/*',
    '/random',
    '/aniwatch',
  ],
  exclude: [],
}
fs.writeFileSync(path.join(outDir, '_routes.json'), JSON.stringify(routesConfig, null, 2), 'utf8')

// 5. Minimal backend-only Pages router:
// - /party-api/* -> Watch Party Worker
// - /stream* -> direct 307 redirect to CF Stream Edge / Render relay
// - /api/*, /random, /aniwatch -> NYANIME_WORKER service binding (with caches.default for public GET APIs)
const workerSource = `const DEFAULT_CF_WORKER_ORIGIN = 'https://nyanime-v2.anjishnusengupta947.workers.dev';
const DEFAULT_RENDER_ORIGIN = 'https://nyanime-5nwv.onrender.com';
const DEFAULT_STREAM_ORIGIN = 'https://nyanime-stream-edge.anjishnusengupta947.workers.dev';
const DEFAULT_PARTY_ORIGIN = 'https://nyanime-watch-party.anjishnusengupta947.workers.dev';
const PUBLIC_API_CACHE_RE = /^\\/api\\/(?:github-stars|media|browse|search|anime\\/\\d+\\/(?:episodes|skip-times))$/;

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

    const cfWorkerOrigin = (env.CF_WORKER_ORIGIN || DEFAULT_CF_WORKER_ORIGIN).replace(/\\/+$/, '');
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

    if (reqUrl.pathname === '/api/cli' || reqUrl.pathname.startsWith('/api/cli/')) {
      // firebase-admin (@grpc/grpc-js) requires full Node.js runtime; route CLI API calls to Render.
      try {
        return await fetch(renderOrigin + reqUrl.pathname + reqUrl.search, {
          method: request.method,
          headers: forwardHeaders(request.headers, reqUrl.host),
          body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
        });
      } catch {
        return Response.json({ error: 'CLI API unreachable' }, { status: 502 });
      }
    }

    if (reqUrl.pathname === '/stream' || reqUrl.pathname.startsWith('/stream/')) {
      const rawStreamTarget = reqUrl.searchParams.get('url') || '';
      const isCfOnly = /dramahot|drama1\\.cfd|mysubsplay/i.test(rawStreamTarget);
      const targetBase = isCfOnly || rawStreamTarget.length % 2 === 0 ? streamOrigin : renderOrigin;
      return Response.redirect(targetBase + reqUrl.pathname + reqUrl.search, 307);
    }

    const isGet = request.method === 'GET';
    const cacheTtl = isGet && PUBLIC_API_CACHE_RE.test(reqUrl.pathname) ? 180 : 0;
    const edgeCache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
    const cacheKey = cacheTtl > 0
      ? new Request(reqUrl.origin + reqUrl.pathname + reqUrl.search + (reqUrl.search ? '&' : '?') + '_cf_cv=3', { method: 'GET' })
      : null;

    if (edgeCache && cacheKey) {
      const hit = await edgeCache.match(cacheKey);
      if (hit) return hit;
    }

    try {
      const upstream = env.NYANIME_WORKER
        ? await env.NYANIME_WORKER.fetch(request)
        : await fetch(cfWorkerOrigin + reqUrl.pathname + reqUrl.search, {
            method: request.method,
            headers: forwardHeaders(request.headers, reqUrl.host),
            body: isGet || request.method === 'HEAD' ? undefined : request.body,
            redirect: 'manual',
          });

      const loc = upstream.headers.get('location');
      if (loc && loc.startsWith(cfWorkerOrigin)) {
        const patched = new Headers(upstream.headers);
        patched.set('location', reqUrl.origin + loc.slice(cfWorkerOrigin.length));
        return new Response(upstream.body, {
          status: upstream.status,
          statusText: upstream.statusText,
          headers: patched,
        });
      }

      if (edgeCache && cacheKey && isGet && upstream.status === 200 && upstream.headers.get('content-length') !== '0') {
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
      return new Response(JSON.stringify({ error: 'Backend temporarily unavailable' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  },
};
`;

fs.writeFileSync(path.join(outDir, '_worker.js'), workerSource, 'utf8')
console.log('Generated pure static Cloudflare Pages frontend + backend-only router in .pages-dist/')
