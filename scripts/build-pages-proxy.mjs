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
    const isRscOrAction =
      request.headers.has('rsc') ||
      request.headers.has('next-router-state-tree') ||
      request.headers.has('next-action');

    const cacheTtl = isImmutable
      ? 31536000
      : isGet && PUBLIC_API_CACHE_RE.test(reqUrl.pathname)
      ? 180
      : isGet && !isRscOrAction && !request.headers.has('authorization') && PUBLIC_HTML_CACHE_RE.test(reqUrl.pathname)
      ? 120
      : 0;

    const edgeCache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
    const cacheKey = cacheTtl > 0 ? new Request(reqUrl.origin + reqUrl.pathname + reqUrl.search, { method: 'GET' }) : null;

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
console.log('Generated Cloudflare Pages edge-to-Vercel router in .pages-dist/')
