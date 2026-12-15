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

// Thin Cloudflare Pages router (<0.4ms CPU):
// - apex nyanime.qd.je -> https://www.nyanime.qd.je (308 redirect)
// - /party-api*        -> nyanime-watch-party Worker (HTTP + WebSocket Durable Object rooms)
// - /stream*           -> nyanime-stream-edge Worker (zero Vercel/Render bandwidth burn)
// - static assets      -> Cloudflare Pages ASSETS CDN (0ms CPU)
// - public cacheable   -> Cloudflare edge cache (cuts Vercel SSR/API CPU bursts)
// - SSR / API routes   -> Vercel Next.js 16 (real ISR, no 10ms CPU cap), with NYANIME_WORKER failover
const workerSource = `const DEFAULT_VERCEL_ORIGIN = 'https://nyanime-v2.vercel.app';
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
  async fetch(request, env) {
    const reqUrl = new URL(request.url);
    if (reqUrl.hostname === 'nyanime.qd.je') {
      return Response.redirect('https://www.nyanime.qd.je' + reqUrl.pathname + reqUrl.search, 308);
    }

    const vercelOrigin = (env.VERCEL_ORIGIN || DEFAULT_VERCEL_ORIGIN).replace(/\\/+$/, '');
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
      const target = streamOrigin + reqUrl.pathname + reqUrl.search;
      try {
        return await fetch(target, {
          method: request.method,
          headers: forwardHeaders(request.headers, reqUrl.host),
          redirect: 'manual',
        });
      } catch {
        if (env.NYANIME_WORKER) return env.NYANIME_WORKER.fetch(request);
        return new Response('Stream edge unreachable', { status: 502 });
      }
    }

    if (env.ASSETS && STATIC_ASSET_RE.test(reqUrl.pathname) && (request.method === 'GET' || request.method === 'HEAD')) {
      const assetRes = await env.ASSETS.fetch(request);
      if (assetRes.status !== 404) return assetRes;
    }

    try {
      const target = vercelOrigin + reqUrl.pathname + reqUrl.search;
      const isGet = request.method === 'GET' || request.method === 'HEAD';
      const isImmutable = reqUrl.pathname.startsWith('/_next/static/');
      const isRscOrAction =
        request.headers.has('rsc') ||
        request.headers.has('next-router-state-tree') ||
        request.headers.has('next-action');

      let cfCache;
      if (isImmutable) {
        cfCache = { cacheEverything: true, cacheTtlByStatus: { '200-299': 31536000 } };
      } else if (isGet && PUBLIC_API_CACHE_RE.test(reqUrl.pathname)) {
        cfCache = { cacheEverything: true, cacheTtlByStatus: { '200-299': 120, '404': 10, '500-599': 0 } };
      } else if (isGet && !isRscOrAction && !request.headers.has('authorization') && PUBLIC_HTML_CACHE_RE.test(reqUrl.pathname)) {
        cfCache = { cacheEverything: true, cacheTtlByStatus: { '200-299': 60 } };
      }

      const upstream = await fetch(target, {
        method: request.method,
        headers: forwardHeaders(request.headers, reqUrl.host),
        body: isGet ? undefined : request.body,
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
