/**
 * Single-file Web-Standard HLS & media relay for Deno Deploy (no credit card required).
 * Deploy: deno deploy --prod scripts/deno-relay.ts
 * Or paste directly into a Deno Deploy playground project.
 */

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Cross-Origin-Resource-Policy': 'cross-origin',
}

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36'

const ALLOWED_HEADERS = new Set(['referer', 'origin', 'user-agent', 'cookie', 'accept-language'])

function isBlockedHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h === '::1' ||
    h === '0.0.0.0' ||
    h === 'metadata.google.internal'
  ) {
    return true
  }
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    if (a === 10 || a === 127 || a === 0) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true
  }
  if (/^(fc|fd|fe80)/i.test(h)) return true
  return false
}

function parseSafeTarget(raw: string): URL | null {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    if (isBlockedHostname(u.hostname)) return null
    return u
  } catch {
    return null
  }
}

function decodeHeadersParam(hParam: string | null): Record<string, string> {
  if (!hParam) return {}
  try {
    let b64 = hParam.replace(/-/g, '+').replace(/_/g, '/')
    while (b64.length % 4) b64 += '='
    const parsed = JSON.parse(atob(b64)) as Record<string, unknown>
    const out: Record<string, string> = {}
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string' && ALLOWED_HEADERS.has(k.toLowerCase())) {
          out[k] = v
        }
      }
    }
    return out
  } catch {
    return {}
  }
}

function encodeHeadersParam(headers: Record<string, string>): string {
  const bytes = new TextEncoder().encode(JSON.stringify(headers))
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function inferContentType(upstreamCt: string | null, pathname: string): string {
  const p = pathname.toLowerCase()
  if (p.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl'
  if (p.endsWith('.vtt')) return 'text/vtt; charset=utf-8'
  if (p.endsWith('.ts') || p.endsWith('.jpg') || p.endsWith('.png') || p.endsWith('.html') || p.endsWith('.css') || p.endsWith('.js')) {
    const ct = (upstreamCt || '').toLowerCase()
    if (!ct || ct.includes('octet-stream') || ct.includes('text/plain') || ct.includes('text/html')) {
      return 'video/mp2t'
    }
  }
  return upstreamCt || 'application/octet-stream'
}

export default {
  async fetch(req: Request): Promise<Response> {
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS })
    }

    const url = new URL(req.url)
    if (url.pathname === '/health') {
      return Response.json({ ok: true, runtime: 'deno-relay' }, { headers: CORS_HEADERS })
    }

    if (url.pathname !== '/stream') {
      return Response.json({ error: 'Not found' }, { status: 404, headers: CORS_HEADERS })
    }

    if (url.searchParams.has('probe')) {
      return new Response(null, { status: 204, headers: CORS_HEADERS })
    }

    const target = parseSafeTarget(url.searchParams.get('url') || '')
    if (!target) {
      return Response.json({ error: 'Invalid or blocked url' }, { status: 400, headers: CORS_HEADERS })
    }

    const customHeaders = decodeHeadersParam(url.searchParams.get('h'))
    const upstreamHeaders = new Headers({ 'User-Agent': DEFAULT_UA })
    for (const [k, v] of Object.entries(customHeaders)) upstreamHeaders.set(k, v)
    if (!upstreamHeaders.has('Referer')) upstreamHeaders.set('Referer', `${target.origin}/`)
    const range = req.headers.get('range')
    if (range) upstreamHeaders.set('Range', range)

    let currentUrl = target.toString()
    let upstreamRes: Response | null = null
    try {
      for (let hop = 0; hop < 5; hop++) {
        const res = await fetch(currentUrl, {
          headers: upstreamHeaders,
          redirect: 'manual',
          signal: AbortSignal.timeout(12_000),
        })
        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get('location')
          if (!loc) break
          const next = parseSafeTarget(new URL(loc, currentUrl).toString())
          if (!next) {
            return Response.json({ error: 'Blocked redirect target' }, { status: 403, headers: CORS_HEADERS })
          }
          await res.body?.cancel().catch(() => {})
          currentUrl = next.toString()
          continue
        }
        upstreamRes = res
        break
      }
    } catch {
      return Response.json({ error: 'Upstream timeout or error' }, { status: 503, headers: CORS_HEADERS })
    }

    if (!upstreamRes) {
      return Response.json({ error: 'Too many redirects' }, { status: 502, headers: CORS_HEADERS })
    }
    if (!upstreamRes.ok) {
      const status = upstreamRes.status
      await upstreamRes.body?.cancel().catch(() => {})
      return Response.json({ error: `Upstream HTTP ${status}` }, { status, headers: CORS_HEADERS })
    }

    const finalTarget = new URL(currentUrl)
    const ct = upstreamRes.headers.get('content-type') || ''
    const isM3u8 =
      finalTarget.pathname.toLowerCase().endsWith('.m3u8') || ct.toLowerCase().includes('mpegurl')

    if (isM3u8) {
      const text = await upstreamRes.text()
      const base = new URL('.', currentUrl).toString()
      const hEncoded = encodeHeadersParam({
        ...customHeaders,
        Referer: upstreamHeaders.get('Referer') || `${finalTarget.origin}/`,
      })
      const toProxy = (uri: string) => {
        if (uri.startsWith('/stream?')) return uri
        const abs = /^https?:\/\//i.test(uri)
          ? uri
          : uri.startsWith('/')
            ? `${finalTarget.origin}${uri}`
            : `${base}${uri}`
        return `/stream?url=${encodeURIComponent(abs)}&h=${hEncoded}`
      }
      const rewritten = text
        .replace(/URI="([^"]+)"/g, (_m, u: string) => `URI="${toProxy(u)}"`)
        .split('\n')
        .map((line) => {
          const trimmed = line.trim()
          if (!trimmed || trimmed.startsWith('#')) return line
          return toProxy(trimmed)
        })
        .join('\n')

      return new Response(rewritten, {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'application/vnd.apple.mpegurl',
          'Cache-Control': 'no-cache',
        },
      })
    }

    const outHeaders = new Headers(CORS_HEADERS)
    for (const key of ['content-length', 'content-range', 'accept-ranges']) {
      const val = upstreamRes.headers.get(key)
      if (val) outHeaders.set(key, val)
    }
    if (!outHeaders.has('Accept-Ranges')) outHeaders.set('Accept-Ranges', 'bytes')
    outHeaders.set('Content-Type', inferContentType(ct, finalTarget.pathname))
    outHeaders.set('Cache-Control', 'public, max-age=3600')

    return new Response(upstreamRes.body, { status: upstreamRes.status, headers: outHeaders })
  },
}
