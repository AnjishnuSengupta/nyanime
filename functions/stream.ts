/**
 * Cloudflare Pages Function: HLS/M3U8 Stream Proxy
 * Handles CORS, header forwarding, and playlist URL rewriting
 * Endpoint: /stream?url=<encoded_video_url>&h=<base64_headers>
 */

type CFContext = { 
  request: Request;
  env?: Record<string, string>;
  waitUntil?: (promise: Promise<unknown>) => void;
};

// MegaCloud ecosystem domains - all require megacloud.blog referer
// These domains frequently change, so include common patterns
const MEGACLOUD_DOMAINS = [
  'megacloud', 'haildrop', 'rapid-cloud', 'megaup',
  'lightningspark', 'sunshinerays', 'surfparadise',
  'moonjump', 'skydrop', 'wetransfer', 'bicdn',
  'bcdn', 'b-cdn', 'bunny', 'mcloud', 'fogtwist',
  'statics', 'mgstatics', 'lasercloud', 'cloudrax',
  'stormshade', 'thunderwave', 'raincloud', 'snowfall',
  'rainveil', 'thunderstrike', 'sunburst', 'clearskyline'  // CDN domains including thunderstrike77.online, sunburst93.live, clearskyline88.online
];

function getRefererForHost(hostname: string, customReferer?: string): string {
  if (customReferer) return customReferer;
  
  const host = hostname.toLowerCase();
  
  // Check if it's a MegaCloud CDN
  if (MEGACLOUD_DOMAINS.some(domain => host.includes(domain))) {
    return 'https://megacloud.blog/';
  }
  
  if (host.includes('vidcloud') || host.includes('vidstreaming')) {
    return 'https://vidcloud.blog/';
  }
  
  if (host.includes('hianime') || host.includes('aniwatch')) {
    return 'https://hianime.to/';
  }
  
  if (host.includes('gogoanime') || host.includes('gogocdn')) {
    return 'https://gogoanime.cl/';
  }

  if (host.includes('zokoanime')) return 'https://zokoanime.video/';
  if (host.includes('anv.to')) return 'https://anv.to/';
  if (host.includes('shonen.to')) return 'https://shonen.to/';
  if (host.includes('uqload')) return 'https://uqload.vc/';
  if (host.includes('animeheaven')) return 'https://animeheaven.me/';

  // Default to megacloud.blog for unknown anime CDNs
  return 'https://megacloud.blog/';
}

const ALLOWED_PROXY_HEADERS = new Set([
  'referer',
  'origin',
  'user-agent',
  'cookie',
  'accept',
  'accept-language',
]);

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.localdomain', '.home.arpa'];

function isBlockedIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const parts = m.slice(1).map(Number);
  if (parts.some((n) => n < 0 || n > 255)) return true;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  return false;
}

function assertSafeExternalUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw Object.assign(new Error('Only HTTP and HTTPS protocols are allowed'), { statusCode: 400 });
  }
  if (parsed.username || parsed.password) {
    throw Object.assign(new Error('URLs with embedded credentials are not allowed'), { statusCode: 400 });
  }
  const rawHost = parsed.hostname.trim().toLowerCase();
  const host = (rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost).replace(/\.+$/, '');
  if (!host || BLOCKED_HOSTNAMES.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) {
    throw Object.assign(new Error('Target host is not allowed'), { statusCode: 403 });
  }
  if (isBlockedIpv4(host)) {
    throw Object.assign(new Error('Target IP is not allowed'), { statusCode: 403 });
  }
  if (host.includes(':')) {
    const cleanV6 = host.split('%')[0];
    if (cleanV6 === '::' || cleanV6 === '::1' || cleanV6.startsWith('::ffff:') || /^f[cd]/i.test(cleanV6) || /^fe[89ab]/i.test(cleanV6) || /^ff/i.test(cleanV6)) {
      throw Object.assign(new Error('Target IPv6 address is not allowed'), { statusCode: 403 });
    }
  }
  return parsed;
}

function sanitizeProxyHeaders(customHeaders: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!customHeaders || typeof customHeaders !== 'object' || Array.isArray(customHeaders)) return out;
  for (const [k, v] of Object.entries(customHeaders)) {
    if (typeof k !== 'string' || typeof v !== 'string') continue;
    const lower = k.trim().toLowerCase();
    if (!ALLOWED_PROXY_HEADERS.has(lower)) continue;
    const clean = v.replace(/[\r\n\0]/g, '').trim();
    if (!clean || clean.length > 4096) continue;
    const canonical = lower.split('-').map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('-');
    out[canonical] = clean;
  }
  return out;
}

async function safeFetchWithRedirects(url: string, init: RequestInit, maxRedirects = 5): Promise<Response> {
  let current = url;
  for (let i = 0; i <= maxRedirects; i++) {
    assertSafeExternalUrl(current);
    const resp = await fetch(current, { ...init, redirect: 'manual' });
    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get('location');
      if (!location) return resp;
      current = new URL(location, current).toString();
      continue;
    }
    return resp;
  }
  throw new Error('Too many redirects');
}

export const onRequest = async (context: CFContext) => {
  const { request } = context;
  
  // Handle CORS preflight
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Max-Age': '86400',
      },
    });
  }

  const url = new URL(request.url);
  const targetParam = url.searchParams.get('url');
  const headersParam = url.searchParams.get('h');
  
  if (!targetParam) {
    return new Response(JSON.stringify({ error: 'Missing url parameter' }), { 
      status: 400,
      headers: { 
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      }
    });
  }

  let target: URL;
  try {
    target = assertSafeExternalUrl(targetParam);
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode || 400;
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : 'Invalid url parameter' }), { 
      status,
      headers: { 
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      }
    });
  }

  // Parse custom headers if provided (base64 encoded JSON)
  let customHeaders: Record<string, string> = {};
  if (headersParam) {
    try {
      const decoded = atob(headersParam);
      customHeaders = JSON.parse(decoded);
    } catch {
      // Ignore parsing errors
    }
  }

  // Get the correct referer for this CDN
  const referer = getRefererForHost(
    target.hostname, 
    customHeaders.Referer || customHeaders.referer
  );

  // ── Render backend PRIMARY path ──
  // MegaCloud CDN blocks ALL Cloudflare IPs. Direct fetch from CF Workers/Pages
  // will ALWAYS fail for MegaCloud content. If RENDER_STREAM_PROXY is configured,
  // use the Render backend FIRST — it uses raw http.request() which avoids bot detection
  // and runs on IPs not blocked by MegaCloud.
  const renderBase = (context.env as Record<string, string>)?.RENDER_STREAM_PROXY;
  if (renderBase) {
    console.log(`[stream-proxy] Using Render backend as primary: ${renderBase}`);
    try {
      const renderUrl = new URL(`${renderBase}/stream`);
      renderUrl.searchParams.set('url', targetParam);
      if (headersParam) renderUrl.searchParams.set('h', headersParam);
      
      const renderController = new AbortController();
      const renderTimeout = setTimeout(() => renderController.abort(), 25000);
      
      const renderResp = await fetch(renderUrl.toString(), {
        headers: { 'Accept': '*/*', 'User-Agent': 'Mozilla/5.0' },
        redirect: 'follow',
        signal: renderController.signal,
      });
      clearTimeout(renderTimeout);
      
      if (renderResp.ok || renderResp.status === 206) {
        console.log(`[stream-proxy] Render primary succeeded (${renderResp.status})`);
        const renderHeaders = new Headers();
        for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control']) {
          const val = renderResp.headers.get(h);
          if (val) renderHeaders.set(h, val);
        }
        renderHeaders.set('Access-Control-Allow-Origin', '*');
        renderHeaders.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
        renderHeaders.set('Access-Control-Allow-Headers', '*');
        renderHeaders.set('Cross-Origin-Resource-Policy', 'cross-origin');
        
        return new Response(renderResp.body, {
          status: renderResp.status,
          headers: renderHeaders,
        });
      }
      console.warn(`[stream-proxy] Render primary returned ${renderResp.status}, falling back to direct fetch`);
    } catch (renderErr) {
      console.error('[stream-proxy] Render primary error:', renderErr instanceof Error ? renderErr.message : renderErr);
      console.log('[stream-proxy] Falling back to direct fetch');
    }
  }

  // Build upstream request — keep headers minimal and browser-like.
  // IMPORTANT: Do NOT include Sec-Fetch-*, Accept-Encoding, or Origin headers.
  // These flag requests as bots when sent from a Worker.
  // Match the working server.js (Render) behavior exactly.
  const upstreamHeaders: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept': '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Cache-Control': 'no-cache',
    'Pragma': 'no-cache',
    'Referer': referer,
  };

  // Merge custom headers (allowlist-filtered & sanitized)
  const safeCustom = sanitizeProxyHeaders(customHeaders);
  Object.entries(safeCustom).forEach(([key, value]) => {
    if (key.toLowerCase() !== 'referer') {
      upstreamHeaders[key] = value;
    }
  });

  // Forward Range header for partial content requests
  const rangeHeader = request.headers.get('range');
  if (rangeHeader) {
    upstreamHeaders['Range'] = rangeHeader;
  }

  console.log(`[stream-proxy] Fetching: ${targetParam.substring(0, 80)}... with Referer: ${referer}`);

  try {
    let upstreamResp = await safeFetchWithRedirects(target.toString(), {
      method: 'GET',
      headers: upstreamHeaders,
    });

    const pathLower = target.pathname.toLowerCase();
    const isM3U8File = pathLower.endsWith('.m3u8');
    const looksLikeSegment = pathLower.endsWith('.ts') || pathLower.endsWith('.m4s') || 
                             pathLower.endsWith('.mp4') || pathLower.endsWith('.html') ||
                             pathLower.endsWith('.key') || pathLower.endsWith('.jpg');

    // Referer candidates for retries
    const refererCandidates = [
      'https://megacloud.blog/',
      'https://megacloud.tv/',
      'https://hianime.to/',
      'https://aniwatch.to/',
      `${target.protocol}//${target.host}/`,
    ];

    // Track which headers ultimately worked (for M3U8 URL rewriting)
    let workingHeadersParam = headersParam || '';

    // ── Retry logic for ALL request types when upstream fails ──
    if (!upstreamResp.ok) {
      console.warn(`[stream-proxy] Upstream returned ${upstreamResp.status} for ${pathLower.substring(0, 60)}`);

      for (const ref of refererCandidates) {
        const retryHeaders: Record<string, string> = { ...upstreamHeaders, 'Referer': ref };
        try { retryHeaders['Origin'] = new URL(ref).origin; } catch { /* ignore */ }

        try {
          const retryResp = await safeFetchWithRedirects(target.toString(), {
            method: 'GET',
            headers: retryHeaders,
          });

          if (retryResp.ok) {
            const retryCt = (retryResp.headers.get('content-type') || '').toLowerCase();
            // For M3U8, verify it's a valid playlist
            if (isM3U8File) {
              const preview = await retryResp.clone().text();
              if (/^#EXTM3U/m.test(preview)) {
                upstreamResp = retryResp;
                // Update headers param so rewritten URLs carry the working referer + preserved Cookie/Origin
                try {
                  workingHeadersParam = btoa(JSON.stringify({ ...safeCustom, Referer: ref, Origin: new URL(ref).origin }));
                } catch { /* ignore */ }
                console.log(`[stream-proxy] M3U8 retry with Referer=${ref} succeeded`);
                break;
              }
            } else if (!retryCt.includes('text/html')) {
              upstreamResp = retryResp;
              console.log(`[stream-proxy] Segment retry with Referer=${ref} succeeded`);
              break;
            }
          }
        } catch { /* ignore individual retry errors */ }
      }

      // Also try without Origin header for M3U8 (some CDNs reject cross-origin)
      if (!upstreamResp.ok && isM3U8File) {
        for (const ref of refererCandidates) {
          const retryHeaders: Record<string, string> = { ...upstreamHeaders, 'Referer': ref };
          delete retryHeaders['Origin'];
          try {
            const retryResp = await safeFetchWithRedirects(target.toString(), {
              method: 'GET',
              headers: retryHeaders,
            });
            if (retryResp.ok) {
              const preview = await retryResp.clone().text();
              if (/^#EXTM3U/m.test(preview)) {
                upstreamResp = retryResp;
                try {
                  const nextHeaders: Record<string, string> = { ...safeCustom, Referer: ref };
                  delete nextHeaders['Origin'];
                  workingHeadersParam = btoa(JSON.stringify(nextHeaders));
                } catch { /* ignore */ }
                console.log(`[stream-proxy] M3U8 retry (no-origin) with Referer=${ref} succeeded`);
                break;
              }
            }
          } catch { /* ignore */ }
        }
      }

      if (!upstreamResp.ok) {
        console.error(`[stream-proxy] All retries failed. Final: ${upstreamResp.status} ${upstreamResp.statusText}`);
        
        return new Response(JSON.stringify({ 
          error: `Upstream error: ${upstreamResp.statusText}`,
          status: upstreamResp.status
        }), {
          status: upstreamResp.status,
          headers: {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
          }
        });
      }
    }

    const contentType = upstreamResp.headers.get('content-type') || '';
    const isM3U8 = contentType.toLowerCase().includes('mpegurl') || 
                   contentType.toLowerCase().includes('x-mpegurl') ||
                   isM3U8File;

    // ── Handle HTML responses for segments (allow disguised .html TS/PNG-TS segments) ──
    if (looksLikeSegment && contentType.toLowerCase().includes('text/html')) {
      let isDisguisedSegment = false;
      if (pathLower.endsWith('.html')) {
        try {
          const buf = new Uint8Array(await upstreamResp.clone().arrayBuffer());
          const isTs = buf.length > 0 && buf[0] === 0x47;
          const isPng = buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
          isDisguisedSegment = isTs || isPng;
        } catch {
          isDisguisedSegment = false;
        }
      }

      let htmlRetried = isDisguisedSegment;
      if (!htmlRetried) {
        for (const ref of refererCandidates) {
          const retryHeaders: Record<string, string> = { ...upstreamHeaders, 'Referer': ref };
          try { retryHeaders['Origin'] = new URL(ref).origin; } catch { /* ignore */ }
          try {
            const retryResp = await safeFetchWithRedirects(target.toString(), {
              method: 'GET',
              headers: retryHeaders,
            });
            const retryCt = (retryResp.headers.get('content-type') || '').toLowerCase();
            if (retryResp.ok && !retryCt.includes('text/html')) {
              upstreamResp = retryResp;
              htmlRetried = true;
              console.log(`[stream-proxy] HTML segment retry with Referer=${ref} succeeded`);
              break;
            }
          } catch { /* ignore */ }
        }
      }

      if (!htmlRetried) {
        console.warn(`[stream-proxy] CDN returned HTML for segment: ${pathLower}`);
        return new Response(JSON.stringify({ error: 'CDN returned HTML instead of video data' }), {
          status: 502,
          headers: {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
          }
        });
      }
    }
    
    if (!isM3U8 && (!contentType.includes('text') || looksLikeSegment)) {
      const headers = new Headers();
      
      // Copy relevant headers
      ['content-type', 'content-length', 'content-range', 'accept-ranges'].forEach(h => {
        const val = upstreamResp.headers.get(h);
        if (val) headers.set(h, val);
      });
      
      headers.set('Access-Control-Allow-Origin', '*');
      headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
      headers.set('Access-Control-Allow-Headers', '*');
      headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
      headers.set('Cache-Control', 'public, max-age=3600');
      
      return new Response(upstreamResp.body, { 
        status: upstreamResp.status, 
        headers 
      });
    }

    // For M3U8 playlists, read and rewrite URLs
    const text = await upstreamResp.text();
    
    // Validate M3U8 content
    if (!text.includes('#EXTM3U') && !text.includes('#EXT')) {
      // Not a valid playlist, return as-is
      return new Response(text, {
        status: upstreamResp.status,
        headers: {
          'Content-Type': contentType || 'text/plain',
          'Access-Control-Allow-Origin': '*',
        }
      });
    }

    // Rewrite M3U8 playlist URLs
    const lines = text.split(/\r?\n/);
    const hQuery = workingHeadersParam ? `&h=${encodeURIComponent(workingHeadersParam)}` : '';
    const rewritten = lines.map((line) => {
      const trimmed = line.trim();
      
      // Handle URI="..." in any tag line (#EXT-X-KEY, #EXT-X-MAP, etc.)
      if (trimmed.startsWith('#') && trimmed.includes('URI="')) {
        return line.replace(/URI="([^"]+)"/g, (match, uri) => {
          try {
            const absoluteUrl = new URL(uri, target);
            const proxiedUrl = `${url.origin}/stream?url=${encodeURIComponent(absoluteUrl.toString())}${hQuery}`;
            return `URI="${proxiedUrl}"`;
          } catch {
            return match;
          }
        });
      }
      
      // Keep comments/tags
      if (trimmed.startsWith('#') || trimmed === '') {
        return line;
      }
      
      try {
        // Resolve relative/absolute URLs
        const absoluteUrl = new URL(trimmed, target);
        
        // Proxy through this function
        const proxied = `${url.origin}/stream?url=${encodeURIComponent(absoluteUrl.toString())}${hQuery}`;
        return proxied;
      } catch {
        // Keep original if URL parsing fails
        return line;
      }
    });
    
    const outText = rewritten.join('\n');

    console.log(`[stream-proxy] Rewrote M3U8: ${text.length} -> ${outText.length} bytes`);

    return new Response(outText, { 
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': '*',
        'Cache-Control': 'no-cache',
        'Cross-Origin-Resource-Policy': 'cross-origin',
      }
    });

  } catch (error) {
    console.error('[stream-proxy] Error:', error);
    return new Response(JSON.stringify({
      error: 'Proxy error',
      message: error instanceof Error ? error.message : 'Unknown error'
    }), {
      status: 500,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      }
    });
  }
};
