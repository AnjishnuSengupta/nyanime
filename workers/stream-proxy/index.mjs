const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Cross-Origin-Resource-Policy': 'cross-origin',
}

const BLOCKED_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata.goog',
  '169.254.169.254',
])

const PRIVATE_V4_RE = /^(10\.|127\.|169\.254\.|192\.168\.|0\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|172\.(1[6-9]|2\d|3[01])\.)/

function assertSafeUrl(raw) {
  const url = new URL(raw)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Blocked protocol')
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!host || BLOCKED_HOSTS.has(host) || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Blocked host')
  }
  if (PRIVATE_V4_RE.test(host) || host === '::1' || /^(fe80|fc00|fd|::ffff:)/i.test(host)) {
    throw new Error('Blocked private IP')
  }
  return url
}

function defaultReferer(hostname) {
  const h = hostname.toLowerCase()
  if (h.includes('rapid') || h.includes('mega') || h.includes('rabbit') || h.includes('dokicloud')) {
    return 'https://megacloud.blog/'
  }
  if (h.includes('kwik') || h.includes('animepahe')) return 'https://animepahe.si/'
  if (h.includes('dramahot')) return 'https://zokoanime.video/'
  return `https://${hostname}/`
}

function decodeHeadersParam(hParam) {
  if (!hParam) return {}
  try {
    const bin = atob(hParam.replace(/-/g, '+').replace(/_/g, '/'))
    const parsed = JSON.parse(bin)
    if (!parsed || typeof parsed !== 'object') return {}
    const out = {}
    for (const [k, v] of Object.entries(parsed)) {
      const lower = k.toLowerCase()
      if ((lower === 'referer' || lower === 'origin' || lower === 'user-agent' || lower === 'cookie') && typeof v === 'string') {
        out[k] = v.replace(/[\r\n]/g, '')
      }
    }
    return out
  } catch {
    return {}
  }
}

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS })
    }

    const reqUrl = new URL(request.url)
    if (reqUrl.pathname !== '/stream') {
      return new Response('OK', { status: 200, headers: CORS_HEADERS })
    }
    if (reqUrl.searchParams.has('probe')) {
      return new Response(null, { status: 204, headers: CORS_HEADERS })
    }

    const rawTarget = reqUrl.searchParams.get('url')
    if (!rawTarget) {
      return Response.json({ error: 'Missing url parameter' }, { status: 400, headers: CORS_HEADERS })
    }

    let target
    try {
      target = assertSafeUrl(rawTarget)
    } catch (err) {
      return Response.json({ error: err?.message || 'Blocked URL' }, { status: 403, headers: CORS_HEADERS })
    }

    const custom = decodeHeadersParam(reqUrl.searchParams.get('h'))
    const referer = custom.Referer || custom.referer || defaultReferer(target.hostname)
    const upstreamHeaders = {
      'User-Agent':
        custom['User-Agent'] ||
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Referer: referer,
    }
    if (custom.Origin) upstreamHeaders.Origin = custom.Origin
    if (custom.Cookie) upstreamHeaders.Cookie = custom.Cookie
    const range = request.headers.get('range')
    if (range) upstreamHeaders.Range = range

    const lowerPath = target.pathname.toLowerCase()
    const isM3U8 = lowerPath.endsWith('.m3u8')
    const fetchOpts = { headers: upstreamHeaders, redirect: 'follow', signal: AbortSignal.timeout(12000) }
    if (!isM3U8 && !range) {
      fetchOpts.cf = { cacheEverything: true, cacheTtlByStatus: { '200-299': 3600 } }
    }

    let res = await fetch(target.toString(), fetchOpts)
    if (!res.ok) {
      for (const fallbackRef of ['https://megacloud.blog/', `${target.origin}/`]) {
        if (fallbackRef === referer) continue
        await res.body?.cancel().catch(() => {})
        res = await fetch(target.toString(), { ...fetchOpts, headers: { ...upstreamHeaders, Referer: fallbackRef } })
        if (res.ok) break
      }
    }

    if (!res.ok) {
      return Response.json({ error: `Upstream ${res.status}` }, { status: res.status, headers: CORS_HEADERS })
    }

    const ct = (res.headers.get('content-type') || '').toLowerCase()
    if (isM3U8 || ct.includes('mpegurl')) {
      const text = await res.text()
      const base = new URL('.', target).toString()
      const hEnc = reqUrl.searchParams.get('h') || ''
      const rewrite = (uri) => {
        const abs = /^https?:\/\//i.test(uri) ? uri : uri.startsWith('/') ? `${target.origin}${uri}` : `${base}${uri}`
        return `${reqUrl.origin}/stream?url=${encodeURIComponent(abs)}${hEnc ? `&h=${encodeURIComponent(hEnc)}` : ''}`
      }
      const rewritten = text
        .replace(/URI="([^"]+)"/g, (_, u) => `URI="${rewrite(u)}"`)
        .split('\n')
        .map((line) => {
          const t = line.trim()
          return !t || t.startsWith('#') ? line : rewrite(t)
        })
        .join('\n')
      return new Response(rewritten, {
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-cache' },
      })
    }

    if (lowerPath.endsWith('.srt')) {
      const rawSrt = await res.text()
      const vttText = 'WEBVTT\n\n' + rawSrt.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
      return new Response(vttText, {
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'public, max-age=3600, s-maxage=3600' },
      })
    }

    const outHeaders = new Headers(CORS_HEADERS)
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const val = res.headers.get(h)
      if (val) outHeaders.set(h, val)
    }
    if (
      /\.(ts|jpg|jpeg|png|webp|js|html)$/.test(lowerPath) &&
      (!ct || ct.includes('octet-stream') || ct.includes('text/html') || ct.includes('text/plain'))
    ) {
      outHeaders.set('Content-Type', 'video/mp2t')
    }
    if (!outHeaders.has('accept-ranges')) outHeaders.set('Accept-Ranges', 'bytes')
    outHeaders.set('Cache-Control', 'public, max-age=3600, s-maxage=3600')
    return new Response(res.body, { status: res.status, headers: outHeaders })
  },
}
