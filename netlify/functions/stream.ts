/**
 * Netlify Function: HLS/M3U8 Stream Proxy
 * Handles CORS, header forwarding, and playlist URL rewriting
 * Endpoint: /stream?url=<encoded_video_url>&h=<base64_headers>
 */

import type { Handler, HandlerEvent } from '@netlify/functions';
import dns from 'node:dns';
import net from 'node:net';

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

function stripBrackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((parts[0] << 24) >>> 0) + ((parts[1] << 16) >>> 0) + ((parts[2] << 8) >>> 0) + parts[3];
}

function isBlockedIpv4Int(num: number | null): boolean {
  if (num === null) return true;
  const first = (num >>> 24) & 0xff;
  const second = (num >>> 16) & 0xff;
  if (first === 0 || first === 10 || first === 127 || first >= 224) return true;
  if (first === 100 && second >= 64 && second <= 127) return true;
  if (first === 169 && second === 254) return true;
  if (first === 172 && second >= 16 && second <= 31) return true;
  if (first === 192 && second === 168) return true;
  if (first === 192 && second === 0 && (((num >>> 8) & 0xff) === 0 || ((num >>> 8) & 0xff) === 2)) return true;
  if (first === 198 && (second === 18 || second === 19)) return true;
  if (first === 198 && second === 51 && ((num >>> 8) & 0xff) === 100) return true;
  if (first === 203 && second === 0 && ((num >>> 8) & 0xff) === 113) return true;
  return false;
}

function isBlockedIp(rawIp: string): boolean {
  const ip = stripBrackets(rawIp.trim().split('%')[0]).toLowerCase();
  const family = net.isIP(ip);
  if (family === 4) return isBlockedIpv4Int(ipv4ToInt(ip));
  if (family === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('::ffff:')) {
      const rest = ip.slice('::ffff:'.length);
      if (net.isIPv4(rest)) return isBlockedIpv4Int(ipv4ToInt(rest));
      const hexParts = rest.split(':');
      if (hexParts.length === 2 && /^[0-9a-f]{1,4}$/.test(hexParts[0]) && /^[0-9a-f]{1,4}$/.test(hexParts[1])) {
        return isBlockedIpv4Int(((parseInt(hexParts[0], 16) << 16) >>> 0) + parseInt(hexParts[1], 16));
      }
    }
    if (ip.startsWith('::') && net.isIPv4(ip.slice(2))) return isBlockedIpv4Int(ipv4ToInt(ip.slice(2)));
    if (/^f[cd][0-9a-f]{2}:/i.test(ip) || /^fe[89ab][0-9a-f]:/i.test(ip) || /^ff[0-9a-f]{2}:/i.test(ip)) return true;
    return false;
  }
  return true;
}

async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw Object.assign(new Error('Only HTTP and HTTPS protocols are allowed'), { statusCode: 400 });
  }
  if (parsed.username || parsed.password) {
    throw Object.assign(new Error('URLs with embedded credentials are not allowed'), { statusCode: 400 });
  }
  const host = stripBrackets(parsed.hostname.trim().toLowerCase()).replace(/\.+$/, '');
  if (!host || BLOCKED_HOSTNAMES.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) {
    throw Object.assign(new Error('Target host is not allowed'), { statusCode: 403 });
  }
  if (net.isIP(host)) {
    if (isBlockedIp(host)) throw Object.assign(new Error('Target IP is not allowed'), { statusCode: 403 });
    return parsed;
  }
  try {
    const records = await dns.promises.lookup(host, { all: true });
    if (records.some((r) => isBlockedIp(r.address))) {
      throw Object.assign(new Error('Target resolves to a restricted IP address'), { statusCode: 403 });
    }
  } catch (err) {
    if ((err as { statusCode?: number }).statusCode === 403) throw err;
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
    await assertSafeExternalUrl(current);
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

// MegaCloud ecosystem domains — all require megacloud.blog referer
const MEGACLOUD_DOMAINS = [
  'megacloud', 'haildrop', 'rapid-cloud', 'megaup',
  'lightningspark', 'sunshinerays', 'surfparadise',
  'moonjump', 'skydrop', 'wetransfer', 'bicdn',
  'bcdn', 'b-cdn', 'bunny', 'mcloud', 'fogtwist',
  'statics', 'mgstatics', 'lasercloud', 'cloudrax',
  'stormshade', 'thunderwave', 'raincloud', 'snowfall',
  'rainveil', 'thunderstrike', 'sunburst', 'clearskyline',
];

function getRefererForHost(hostname: string, customReferer?: string): string {
  if (customReferer) return customReferer;
  const host = hostname.toLowerCase();
  if (MEGACLOUD_DOMAINS.some(d => host.includes(d))) return 'https://megacloud.blog/';
  if (host.includes('vidcloud') || host.includes('vidstreaming')) return 'https://vidcloud.blog/';
  if (host.includes('hianime') || host.includes('aniwatch')) return 'https://hianime.to/';
  if (host.includes('gogoanime') || host.includes('gogocdn')) return 'https://gogoanime.cl/';
  if (host.includes('kwik') || host.includes('animepahe')) return 'https://animepahe.ru/';
  return 'https://megacloud.blog/';
}

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Cross-Origin-Resource-Policy': 'cross-origin',
};

export const handler: Handler = async (event: HandlerEvent) => {
  // CORS preflight
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: { ...corsHeaders, 'Access-Control-Max-Age': '86400' },
      body: '',
    };
  }

  const qs = event.queryStringParameters || {};
  const targetParam = qs.url;
  const headersParam = qs.h;

  if (!targetParam) {
    return {
      statusCode: 400,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
      body: JSON.stringify({ error: 'Missing url parameter' }),
    };
  }

  let target: URL;
  try {
    target = await assertSafeExternalUrl(targetParam);
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode || 400;
    return {
      statusCode: status,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
      body: JSON.stringify({ error: err instanceof Error ? err.message : 'Invalid url parameter' }),
    };
  }

  // Parse custom headers (base64 JSON)
  let customHeaders: Record<string, string> = {};
  if (headersParam) {
    try {
      customHeaders = JSON.parse(Buffer.from(headersParam, 'base64').toString('utf-8'));
    } catch { /* ignore */ }
  }

  const referer = getRefererForHost(
    target.hostname,
    customHeaders.Referer || customHeaders.referer
  );

  // Use root-relative path in M3U8 rewrites to avoid Host header injection
  const requestOrigin = '';

  // ── Render backend PRIMARY path ──
  // Netlify runs on AWS IPs which are frequently blocked by MegaCloud CDN.
  // The Render backend uses raw http.request() which avoids bot detection.
  const renderBase = process.env.RENDER_STREAM_PROXY;
  if (renderBase) {
    console.log(`[stream-proxy] Using Render backend as primary: ${renderBase}`);
    try {
      const renderUrl = new URL(`${renderBase}/stream`);
      renderUrl.searchParams.set('url', targetParam);
      if (headersParam) renderUrl.searchParams.set('h', headersParam);

      const renderController = new AbortController();
      const renderTimeout = setTimeout(() => { renderController.abort(); }, 25000);

      const renderResp = await fetch(renderUrl.toString(), {
        headers: { Accept: '*/*', 'User-Agent': 'Mozilla/5.0' },
        redirect: 'follow',
        signal: renderController.signal,
      });
      clearTimeout(renderTimeout);

      if (renderResp.ok || renderResp.status === 206) {
        console.log(`[stream-proxy] Render primary succeeded (${renderResp.status})`);
        const ct = renderResp.headers.get('content-type') || 'application/octet-stream';
        const isM3U8 = ct.includes('mpegurl') || ct.includes('x-mpegurl') || target.pathname.toLowerCase().endsWith('.m3u8');

        if (isM3U8) {
          // Read and rewrite playlist so segment URLs go through THIS proxy
          const text = await renderResp.text();
          const hQuery = headersParam ? `&h=${encodeURIComponent(headersParam)}` : '';
          const lines = text.split(/\r?\n/).map(line => {
            const trimmed = line.trim();
            if (trimmed.startsWith('#') && trimmed.includes('URI="')) {
              return line.replace(/URI="([^"]+)"/g, (_match, uri) => {
                try {
                  const abs = new URL(uri, target);
                  return `URI="${requestOrigin}/stream?url=${encodeURIComponent(abs.toString())}${hQuery}"`;
                } catch { return _match; }
              });
            }
            if (trimmed.startsWith('#') || trimmed === '') return line;
            try {
              const abs = new URL(trimmed, target);
              return `${requestOrigin}/stream?url=${encodeURIComponent(abs.toString())}${hQuery}`;
            } catch { return line; }
          });
          return {
            statusCode: 200,
            headers: { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-cache', ...corsHeaders },
            body: lines.join('\n'),
          };
        }

        // Binary segment — return as base64
        const buf = Buffer.from(await renderResp.arrayBuffer());
        const respHeaders: Record<string, string> = { ...corsHeaders, 'Cache-Control': 'public, max-age=3600' };
        const cl = renderResp.headers.get('content-length');
        if (cl) respHeaders['Content-Length'] = cl;
        respHeaders['Content-Type'] = ct;

        return {
          statusCode: renderResp.status,
          headers: respHeaders,
          body: buf.toString('base64'),
          isBase64Encoded: true,
        };
      }
      console.warn(`[stream-proxy] Render primary returned ${renderResp.status}, falling back to direct`);
    } catch (err) {
      console.error('[stream-proxy] Render primary error:', err instanceof Error ? err.message : err);
    }
  }

  // ── Direct fetch fallback ──
  const upstreamHeaders: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
    Referer: referer,
  };
  // Merge custom headers (allowlist-filtered & sanitized)
  const safeCustom = sanitizeProxyHeaders(customHeaders);
  Object.entries(safeCustom).forEach(([k, v]) => {
    if (k.toLowerCase() !== 'referer') upstreamHeaders[k] = v;
  });
  // Forward Range header
  const rangeHeader = event.headers?.range || event.headers?.Range;
  if (rangeHeader) upstreamHeaders['Range'] = rangeHeader;

  const pathLower = target.pathname.toLowerCase();
  const isM3U8File = pathLower.endsWith('.m3u8');
  const looksLikeSegment = pathLower.endsWith('.ts') || pathLower.endsWith('.m4s') ||
    pathLower.endsWith('.mp4') || pathLower.endsWith('.html') ||
    pathLower.endsWith('.key') || pathLower.endsWith('.jpg');

  const refererCandidates = [
    'https://megacloud.blog/',
    'https://megacloud.tv/',
    'https://hianime.to/',
    'https://aniwatch.to/',
    `${target.protocol}//${target.host}/`,
  ];

  let workingHeadersParam = headersParam || '';

  console.log(`[stream-proxy] Direct fetch: ${targetParam.substring(0, 80)}... Referer: ${referer}`);

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => { controller.abort(); }, 25000);
    let upstreamResp = await safeFetchWithRedirects(target.toString(), {
      method: 'GET',
      headers: upstreamHeaders,
      signal: controller.signal,
    });
    clearTimeout(timeout);

    // ── Retry with different referers when upstream fails ──
    if (!upstreamResp.ok) {
      console.warn(`[stream-proxy] Upstream ${upstreamResp.status} — retrying`);
      for (const ref of refererCandidates) {
        const rh: Record<string, string> = { ...upstreamHeaders, Referer: ref };
        try { rh['Origin'] = new URL(ref).origin; } catch { /* ignore */ }
        try {
          const rr = await safeFetchWithRedirects(target.toString(), { method: 'GET', headers: rh });
          if (rr.ok) {
            if (isM3U8File) {
              const preview = await rr.clone().text();
              if (/^#EXTM3U/m.test(preview)) {
                upstreamResp = rr;
                try { workingHeadersParam = Buffer.from(JSON.stringify({ Referer: ref, Origin: new URL(ref).origin })).toString('base64'); } catch { /* */ }
                break;
              }
            } else {
              const ct = (rr.headers.get('content-type') || '').toLowerCase();
              if (!ct.includes('text/html')) { upstreamResp = rr; break; }
            }
          }
        } catch { /* */ }
      }

      // M3U8 retry without Origin
      if (!upstreamResp.ok && isM3U8File) {
        for (const ref of refererCandidates) {
          const rh: Record<string, string> = { ...upstreamHeaders, Referer: ref };
          delete rh['Origin'];
          try {
            const rr = await safeFetchWithRedirects(target.toString(), { method: 'GET', headers: rh });
            if (rr.ok) {
              const preview = await rr.clone().text();
              if (/^#EXTM3U/m.test(preview)) {
                upstreamResp = rr;
                try { workingHeadersParam = Buffer.from(JSON.stringify({ Referer: ref })).toString('base64'); } catch { /* */ }
                break;
              }
            }
          } catch { /* */ }
        }
      }

      if (!upstreamResp.ok) {
        return {
          statusCode: upstreamResp.status,
          headers: { 'Content-Type': 'application/json', ...corsHeaders },
          body: JSON.stringify({ error: `Upstream error: ${upstreamResp.statusText}`, status: upstreamResp.status }),
        };
      }
    }

    const contentType = upstreamResp.headers.get('content-type') || '';
    const isM3U8 = contentType.toLowerCase().includes('mpegurl') || contentType.toLowerCase().includes('x-mpegurl') || isM3U8File;

    // Reject HTML responses for segments
    if (looksLikeSegment && contentType.toLowerCase().includes('text/html')) {
      let htmlRetried = false;
      for (const ref of refererCandidates) {
        const rh: Record<string, string> = { ...upstreamHeaders, Referer: ref };
        try { rh['Origin'] = new URL(ref).origin; } catch { /* */ }
        try {
          const rr = await safeFetchWithRedirects(target.toString(), { method: 'GET', headers: rh });
          const ct = (rr.headers.get('content-type') || '').toLowerCase();
          if (rr.ok && !ct.includes('text/html')) { upstreamResp = rr; htmlRetried = true; break; }
        } catch { /* */ }
      }
      if (!htmlRetried) {
        return {
          statusCode: 502,
          headers: { 'Content-Type': 'application/json', ...corsHeaders },
          body: JSON.stringify({ error: 'CDN returned HTML instead of video data' }),
        };
      }
    }

    // ── Return non-M3U8 binary data ──
    if (!isM3U8 && (!contentType.includes('text') || looksLikeSegment)) {
      const buf = Buffer.from(await upstreamResp.arrayBuffer());
      const respHeaders: Record<string, string> = { ...corsHeaders, 'Cache-Control': 'public, max-age=3600' };
      const ct = upstreamResp.headers.get('content-type');
      if (ct) respHeaders['Content-Type'] = ct;
      const cl = upstreamResp.headers.get('content-length');
      if (cl) respHeaders['Content-Length'] = cl;

      return {
        statusCode: upstreamResp.status,
        headers: respHeaders,
        body: buf.toString('base64'),
        isBase64Encoded: true,
      };
    }

    // ── Rewrite M3U8 playlist ──
    const text = await upstreamResp.text();
    if (!text.includes('#EXTM3U') && !text.includes('#EXT')) {
      return {
        statusCode: upstreamResp.status,
        headers: { 'Content-Type': contentType || 'text/plain', ...corsHeaders },
        body: text,
      };
    }

    const hQuery = workingHeadersParam ? `&h=${encodeURIComponent(workingHeadersParam)}` : '';
    const lines = text.split(/\r?\n/).map(line => {
      const trimmed = line.trim();
      if (trimmed.startsWith('#') && trimmed.includes('URI="')) {
        return line.replace(/URI="([^"]+)"/g, (_match, uri) => {
          try {
            const abs = new URL(uri, target);
            return `URI="${requestOrigin}/stream?url=${encodeURIComponent(abs.toString())}${hQuery}"`;
          } catch { return _match; }
        });
      }
      if (trimmed.startsWith('#') || trimmed === '') return line;
      try {
        const abs = new URL(trimmed, target);
        return `${requestOrigin}/stream?url=${encodeURIComponent(abs.toString())}${hQuery}`;
      } catch { return line; }
    });

    const outText = lines.join('\n');
    console.log(`[stream-proxy] Rewrote M3U8: ${text.length} -> ${outText.length} bytes`);

    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Cache-Control': 'no-cache',
        ...corsHeaders,
      },
      body: outText,
    };
  } catch (error) {
    console.error('[stream-proxy] Error:', error);
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
      body: JSON.stringify({
        error: 'Proxy error',
        message: error instanceof Error ? error.message : 'Unknown error',
      }),
    };
  }
};
