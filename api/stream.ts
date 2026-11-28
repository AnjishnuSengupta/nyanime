import type { VercelRequest, VercelResponse } from '@vercel/node';
import dns from 'node:dns';
import net from 'node:net';

/**
 * Vercel Serverless Function: HLS/M3U8 Stream Proxy
 * Handles CORS, header forwarding, and playlist URL rewriting
 * Endpoint: /api/stream?url=<encoded_video_url>&h=<base64_headers>
 */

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

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
) {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Max-Age', '86400');
    return res.status(204).end();
  }

  if (req.query.probe !== undefined) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.status(204).end();
  }

  try {
    const { url: targetUrl, h: headersParam } = req.query;

    if (!targetUrl || typeof targetUrl !== 'string') {
      return res.status(400).json({ error: 'Missing or invalid url parameter' });
    }

    // Validate URL & enforce SSRF protection
    let targetURL: URL;
    try {
      targetURL = await assertSafeExternalUrl(targetUrl);
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode || 400;
      return res.status(status).json({ error: err instanceof Error ? err.message : 'Invalid URL' });
    }

    const inferDirectMediaType = (upstreamContentType: string | null, pathname: string): string => {
      const ct = (upstreamContentType || '').toLowerCase();
      const lowerPath = pathname.toLowerCase();
      const isUnknownBinary = !ct || ct.includes('application/octet-stream');
      const looksLikeDirectVideoPath = /\/media\d*\/videos\//.test(lowerPath) || /\/videos\//.test(lowerPath);

      if (!isUnknownBinary) return upstreamContentType || 'application/octet-stream';
      if (lowerPath.endsWith('.webm')) return 'video/webm';
      if (lowerPath.endsWith('.m4v')) return 'video/mp4';
      if (lowerPath.endsWith('.mp4')) return 'video/mp4';
      if (looksLikeDirectVideoPath) return 'video/mp4';
      return upstreamContentType || 'application/octet-stream';
    };

    // Parse custom headers if provided (base64 encoded JSON)
    let customHeaders: Record<string, string> = {};
    if (headersParam && typeof headersParam === 'string') {
      try {
        const decoded = Buffer.from(headersParam, 'base64').toString('utf-8');
        customHeaders = JSON.parse(decoded);
      } catch {
        // Ignore parsing errors
      }
    }

    // Determine the correct referer based on the target URL
    let referer = customHeaders.Referer || customHeaders.referer || '';
    
    // Map known CDN domains to their correct referers
    // These CDNs are used by various anime streaming sources and require specific referers
    const hostname = targetURL.hostname.toLowerCase();
    
    // MegaCloud ecosystem domains - all require megacloud.blog referer
    // These domains frequently change, so include common patterns
    const megacloudDomains = [
      'megacloud', 'haildrop', 'rapid-cloud', 'megaup',
      'lightningspark', 'sunshinerays', 'surfparadise',
      'moonjump', 'skydrop', 'wetransfer', 'bicdn',
      'bcdn', 'b-cdn', 'bunny', 'mcloud', 'fogtwist',
      'statics', 'mgstatics', 'lasercloud', 'cloudrax',
      'stormshade', 'thunderwave', 'raincloud', 'snowfall',
      'rainveil', 'thunderstrike', 'sunburst', 'clearskyline'  // CDN domains including thunderstrike77.online, sunburst93.live, clearskyline88.online
    ];
    
    const isMegacloudCDN = megacloudDomains.some(domain => hostname.includes(domain));
    
    if (isMegacloudCDN) {
      referer = referer || 'https://megacloud.blog/';
    } else if (hostname.includes('vidcloud') || hostname.includes('vidstreaming')) {
      referer = referer || 'https://vidcloud.blog/';
    } else if (hostname.includes('hianime') || hostname.includes('aniwatch')) {
      referer = referer || 'https://hianime.to/';
    } else if (hostname.includes('gogoanime') || hostname.includes('gogocdn')) {
      referer = referer || 'https://gogoanime.cl/';
    } else if (hostname.includes('kwik') || hostname.includes('animepahe')) {
      referer = referer || 'https://animepahe.ru/';
    }
    
    // If still no referer, use megacloud.blog as default (most common for anime CDNs)
    if (!referer) {
      referer = 'https://megacloud.blog/';
    }

    // ── Render backend PRIMARY path ──
    // Vercel runs on AWS datacenter IPs which are frequently blocked by MegaCloud CDN.
    // If RENDER_STREAM_PROXY is configured, use it FIRST (not as a last resort)
    // because the Render backend uses raw http.request() which avoids bot detection.
    const renderBase = process.env.RENDER_STREAM_PROXY;
    if (renderBase) {
      console.log(`[stream-proxy] Using Render backend as primary: ${renderBase}`);
      try {
        const renderUrl = new URL(`${renderBase}/stream`);
        renderUrl.searchParams.set('url', targetUrl);
        if (typeof headersParam === 'string' && headersParam) {
          renderUrl.searchParams.set('h', headersParam);
        }
        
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
          const renderCt = inferDirectMediaType(renderResp.headers.get('content-type'), targetURL.pathname);
          res.setHeader('Content-Type', renderCt);
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
          res.setHeader('Access-Control-Allow-Headers', '*');
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          
          const renderCl = renderResp.headers.get('content-length');
          if (renderCl) res.setHeader('Content-Length', renderCl);
          const renderCr = renderResp.headers.get('content-range');
          if (renderCr) res.setHeader('Content-Range', renderCr);
          const renderAr = renderResp.headers.get('accept-ranges');
          if (renderAr) res.setHeader('Accept-Ranges', renderAr);
          
          res.status(renderResp.status);
          const reader = renderResp.body?.getReader();
          if (reader) {
            const pump = async (): Promise<void> => {
              const { value, done } = await reader.read();
              if (done) { res.end(); return; }
              res.write(Buffer.from(value));
              return pump();
            };
            await pump();
            return;
          }
          return res.end();
        }
        console.warn(`[stream-proxy] Render primary returned ${renderResp.status}, falling back to direct fetch`);
      } catch (renderErr) {
        console.error('[stream-proxy] Render primary error:', renderErr instanceof Error ? renderErr.message : renderErr);
        console.log('[stream-proxy] Falling back to direct fetch');
      }
    }

    // Prepare request headers — keep them minimal and browser-like.
    // IMPORTANT: Do NOT include Sec-Fetch-*, Accept-Encoding, or Origin headers.
    // These are auto-set by real browsers and flag requests as bots from Node.
    // The working server.js (Render) omits these — match that behavior exactly.
    const headers: Record<string, string> = {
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
      headers[key] = value;
    });

    console.log(`[stream-proxy] Fetching direct: ${targetUrl.substring(0, 80)}...`);

    // Fetch the resource with a timeout
    const controller = new AbortController();
    const timeoutId = setTimeout(() => { controller.abort(); }, 25000); // 25 second timeout

    let response: Response;
    try {
      response = await safeFetchWithRedirects(targetURL.toString(), {
        headers,
        method: 'GET',
        signal: controller.signal,
      });
    } catch (fetchError) {
      clearTimeout(timeoutId);
      console.error(`[stream-proxy] Fetch error:`, fetchError);
      const status = (fetchError as { statusCode?: number }).statusCode || 502;
      return res.status(status).json({ 
        error: status === 403 ? 'Target host is not allowed' : 'Failed to fetch upstream resource',
        message: fetchError instanceof Error ? fetchError.message : 'Unknown error'
      });
    }
    
    clearTimeout(timeoutId);

    // Track which headers param to use in M3U8 URL rewriting
    let activeHeadersParam = (typeof headersParam === 'string') ? headersParam : '';

    if (!response.ok) {
      // Retry with different referers for segments AND M3U8 manifests
      const pathLower = targetURL.pathname.toLowerCase();
      const isSegment = pathLower.endsWith('.ts') || pathLower.endsWith('.m4s') || 
                        pathLower.endsWith('.mp4') || pathLower.endsWith('.html') ||
                        pathLower.endsWith('.key') || pathLower.endsWith('.jpg') ||
                        pathLower.endsWith('.jpeg');
      const isM3U8File = pathLower.endsWith('.m3u8');

      console.warn(`[stream-proxy] Upstream returned ${response.status} for ${pathLower.substring(0, 60)}`);
      
      const refererCandidates = [
        'https://megacloud.blog/',
        'https://megacloud.tv/',
        'https://hianime.to/',
        'https://aniwatch.to/',
        `${targetURL.protocol}//${targetURL.host}/`,
      ];

      if (isSegment || isM3U8File) {
        for (const ref of refererCandidates) {
          const retryHeaders = { ...headers, 'Referer': ref };
          try { retryHeaders['Origin'] = new URL(ref).origin; } catch { /* ignore */ }
          try {
            const retryResp = await safeFetchWithRedirects(targetURL.toString(), {
              headers: retryHeaders,
              method: 'GET',
            });

            if (retryResp.ok) {
              if (isM3U8File) {
                // Verify it's actually a valid M3U8
                const preview = await retryResp.clone().text();
                if (/^#EXTM3U/m.test(preview)) {
                  response = retryResp;
                  try {
                    activeHeadersParam = Buffer.from(
                      JSON.stringify({ Referer: ref, Origin: new URL(ref).origin }),
                      'utf-8'
                    ).toString('base64');
                  } catch { /* ignore */ }
                  console.log(`[stream-proxy] M3U8 retry with Referer=${ref} succeeded`);
                  break;
                }
              } else {
                const retryCt = retryResp.headers.get('content-type') || '';
                if (!retryCt.toLowerCase().includes('text/html')) {
                  response = retryResp;
                  console.log(`[stream-proxy] Segment retry with Referer=${ref} succeeded`);
                  break;
                }
              }
            }
          } catch { /* ignore individual retry errors */ }
        }
      }

      // For M3U8, also try without Origin header (some CDNs reject cross-origin)
      if (!response.ok && isM3U8File) {
        for (const ref of refererCandidates) {
          const retryHeaders = { ...headers, 'Referer': ref };
          delete retryHeaders['Origin'];
          try {
            const retryResp = await safeFetchWithRedirects(targetURL.toString(), {
              headers: retryHeaders,
              method: 'GET',
            });
            if (retryResp.ok) {
              const preview = await retryResp.clone().text();
              if (/^#EXTM3U/m.test(preview)) {
                response = retryResp;
                try {
                  activeHeadersParam = Buffer.from(
                    JSON.stringify({ Referer: ref }),
                    'utf-8'
                  ).toString('base64');
                } catch { /* ignore */ }
                console.log(`[stream-proxy] M3U8 retry (no-origin) with Referer=${ref} succeeded`);
                break;
              }
            }
          } catch { /* ignore */ }
        }
      }
      
      if (!response.ok) {
        console.error(`[stream-proxy] All retries failed. Final: ${response.status} ${response.statusText}`);
        
        return res.status(response.status).json({ 
          error: `Upstream error: ${response.statusText}`,
          status: response.status
        });
      }
    }

    const contentType = response.headers.get('content-type') || 'application/octet-stream';
    const pathLower2 = new URL(targetUrl).pathname.toLowerCase();
    const looksLikeSegment = pathLower2.endsWith('.ts') || pathLower2.endsWith('.m4s') || 
                             pathLower2.endsWith('.mp4') || pathLower2.endsWith('.html') ||
                             pathLower2.endsWith('.key') || pathLower2.endsWith('.jpg');
    
    // Set CORS headers for all responses
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Cache-Control', 'public, max-age=300'); // Cache for 5 minutes

    // Strict HTML rejection for ALL media proxy requests (playlists & segments)
    if (contentType.toLowerCase().includes('text/html') || contentType.toLowerCase().includes('application/xhtml+xml')) {
      console.warn(`[stream-proxy] Rejected HTML response upstream: ${targetURL.pathname} (contentType: ${contentType})`);
      return res.status(502).json({ error: 'Upstream returned HTML instead of media' });
    }

    // Check if this is an M3U8 playlist
    const isM3U8 = contentType.includes('mpegurl') || 
                   contentType.includes('x-mpegURL') ||
                   contentType.includes('vnd.apple') ||
                   targetUrl.endsWith('.m3u8');

    if (isM3U8) {
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      
      // Read and rewrite playlist URLs
      const body = await response.text();
      
      if (!body || body.trim() === '') {
        console.error('[stream-proxy] Empty M3U8 response');
        return res.status(502).json({ error: 'Empty M3U8 response from upstream' });
      }
      
      const baseUrl = new URL(targetUrl);
      const basePath = baseUrl.pathname.substring(0, baseUrl.pathname.lastIndexOf('/') + 1);
      
      // Use root-relative proxy path to prevent Host header injection
      const requestOrigin = '';
      
      // Rewrite playlist URLs to proxy through this function
      const lines = body.split('\n');
      const rewrittenLines = lines.map(line => {
        const trimmedLine = line.trim();
        
        // Skip empty lines and comments (except URI in EXT-X-KEY)
        if (!trimmedLine || trimmedLine.startsWith('#')) {
          // Handle EXT-X-KEY with URI
          if (trimmedLine.includes('URI="')) {
            return trimmedLine.replace(/URI="([^"]+)"/, (match, uri) => {
              let absoluteUrl: string;
              try {
                if (uri.startsWith('http://') || uri.startsWith('https://')) {
                  absoluteUrl = uri;
                } else {
                  absoluteUrl = new URL(uri, `${baseUrl.origin}${basePath}`).toString();
                }
              } catch {
                return match;
              }
              const proxiedUrl = `${requestOrigin}/api/stream?url=${encodeURIComponent(absoluteUrl)}${activeHeadersParam ? `&h=${activeHeadersParam}` : ''}`;
              return `URI="${proxiedUrl}"`;
            });
          }
          return line;
        }
        
        // This is a URL line - resolve and proxy it
        let absoluteUrl: string;
        try {
          if (trimmedLine.startsWith('http://') || trimmedLine.startsWith('https://')) {
            absoluteUrl = trimmedLine;
          } else {
            absoluteUrl = new URL(trimmedLine, `${baseUrl.origin}${basePath}`).toString();
          }
        } catch {
          return line; // Keep original if URL parsing fails
        }
        
        // Proxy through our endpoint
        return `${requestOrigin}/api/stream?url=${encodeURIComponent(absoluteUrl)}${activeHeadersParam ? `&h=${activeHeadersParam}` : ''}`;
      });
      
      const rewritten = rewrittenLines.join('\n');
      console.log(`[stream-proxy] Rewrote M3U8: ${body.length} -> ${rewritten.length} bytes`);
      return res.status(200).send(rewritten);
    }

    // For media segments (TS, MP4, KEY files, etc.), stream directly
    const finalCt = inferDirectMediaType(response.headers.get('content-type') || contentType, targetURL.pathname);
    res.setHeader('Content-Type', finalCt);
    
    // Forward content-length if available
    const contentLength = response.headers.get('content-length');
    if (contentLength) {
      res.setHeader('Content-Length', contentLength);
    }
    const contentRange = response.headers.get('content-range');
    if (contentRange) {
      res.setHeader('Content-Range', contentRange);
    }
    const acceptRanges = response.headers.get('accept-ranges');
    if (acceptRanges) {
      res.setHeader('Accept-Ranges', acceptRanges);
    }
    
    // Stream the response instead of buffering entirely into memory
    // This avoids Vercel function timeout for large segments
    res.status(response.status);
    const reader = response.body?.getReader();
    if (!reader) {
      return res.end();
    }
    const pump = async (): Promise<void> => {
      const { value, done } = await reader.read();
      if (done) { res.end(); return; }
      res.write(Buffer.from(value));
      return pump();
    };
    await pump();
    return;

  } catch (error) {
    console.error('[stream-proxy] Error:', error);
    return res.status(500).json({ 
      error: 'Proxy error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
}

// Configure Vercel function
export const config = {
  api: {
    bodyParser: false,
    responseLimit: false, // Allow any size response
  },
  // Increase function timeout (requires Pro plan, but doesn't hurt)
  maxDuration: 30,
};
