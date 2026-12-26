/**
 * Zero-dependency standalone Node.js 20+ HLS & media relay server.
 * Usage: PORT=8787 node scripts/relay-server.mjs
 * Works on Serv00, Render, or any free/self-hosted Node.js host.
 */
import http from 'node:http'
import https from 'node:https'

const PORT = Number(process.env.PORT || 8787)
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Cross-Origin-Resource-Policy': 'cross-origin',
}

const ALLOWED_HEADERS = new Set(['referer', 'origin', 'user-agent', 'cookie', 'accept-language'])

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 32 })
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 32 })

function isBlockedHostname(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '')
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
    const a = Number(v4[1])
    const b = Number(v4[2])
    if (a === 10 || a === 127 || a === 0) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true
  }
  if (/^(fc|fd|fe80)/i.test(h)) return true
  return false
}

function parseSafeTarget(raw) {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    if (isBlockedHostname(u.hostname)) return null
    return u
  } catch {
    return null
  }
}

function decodeHeadersParam(hParam) {
  if (!hParam) return {}
  try {
    let b64 = hParam.replace(/-/g, '+').replace(/_/g, '/')
    while (b64.length % 4) b64 += '='
    const parsed = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'))
    const out = {}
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

function encodeHeadersParam(headers) {
  return Buffer.from(JSON.stringify(headers)).toString('base64url')
}

function inferContentType(upstreamCt, pathname) {
  const p = pathname.toLowerCase()
  if (p.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl'
  if (p.endsWith('.vtt')) return 'text/vtt; charset=utf-8'
  if (/\.(ts|jpg|png|html|css|js)$/i.test(p)) {
    const ct = String(upstreamCt || '').toLowerCase()
    if (!ct || ct.includes('octet-stream') || ct.includes('text/plain') || ct.includes('text/html')) {
      return 'video/mp2t'
    }
  }
  return upstreamCt || 'application/octet-stream'
}

function sendJson(res, status, payload) {
  res.writeHead(status, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(payload))
}

function fetchUpstream(targetUrl, headers, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    const parsed = parseSafeTarget(targetUrl)
    if (!parsed) return reject(new Error('BLOCKED_URL'))
    const isHttps = parsed.protocol === 'https:'
    const mod = isHttps ? https : http
    const req = mod.request(
      parsed,
      {
        method: 'GET',
        headers,
        agent: isHttps ? httpsAgent : httpAgent,
        timeout: 12_000,
      },
      (upRes) => {
        const status = upRes.statusCode || 500
        if (status >= 300 && status < 400 && upRes.headers.location && redirectsLeft > 0) {
          upRes.resume()
          const next = new URL(upRes.headers.location, targetUrl).toString()
          fetchUpstream(next, headers, redirectsLeft - 1).then(resolve, reject)
          return
        }
        resolve({ url: targetUrl, res: upRes })
      }
    )
    req.on('timeout', () => req.destroy(new Error('TIMEOUT')))
    req.on('error', reject)
    req.end()
  })
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS)
    res.end()
    return
  }

  const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`)
  if (reqUrl.pathname === '/health') {
    sendJson(res, 200, { ok: true, runtime: 'node-relay' })
    return
  }

  if (reqUrl.pathname !== '/stream') {
    sendJson(res, 404, { error: 'Not found' })
    return
  }

  if (reqUrl.searchParams.has('probe')) {
    res.writeHead(204, CORS_HEADERS)
    res.end()
    return
  }

  const target = parseSafeTarget(reqUrl.searchParams.get('url') || '')
  if (!target) {
    sendJson(res, 400, { error: 'Invalid or blocked url' })
    return
  }

  const customHeaders = decodeHeadersParam(reqUrl.searchParams.get('h'))
  const upstreamHeaders = { 'User-Agent': DEFAULT_UA, ...customHeaders }
  if (!Object.keys(upstreamHeaders).some((k) => k.toLowerCase() === 'referer')) {
    upstreamHeaders.Referer = `${target.origin}/`
  }
  if (req.headers.range) upstreamHeaders.Range = String(req.headers.range)

  try {
    const { url: finalUrl, res: upRes } = await fetchUpstream(target.toString(), upstreamHeaders)
    const status = upRes.statusCode || 500
    if (status < 200 || status >= 300) {
      upRes.resume()
      sendJson(res, status, { error: `Upstream HTTP ${status}` })
      return
    }

    const finalTarget = new URL(finalUrl)
    const ct = String(upRes.headers['content-type'] || '')
    const isM3u8 =
      finalTarget.pathname.toLowerCase().endsWith('.m3u8') || ct.toLowerCase().includes('mpegurl')

    if (isM3u8) {
      const chunks = []
      for await (const chunk of upRes) chunks.push(chunk)
      const text = Buffer.concat(chunks).toString('utf8')
      const base = new URL('.', finalUrl).toString()
      const refVal =
        upstreamHeaders.Referer || upstreamHeaders.referer || `${finalTarget.origin}/`
      const hEncoded = encodeHeadersParam({ ...customHeaders, Referer: refVal })
      const toProxy = (uri) => {
        if (uri.startsWith('/stream?')) return uri
        const abs = /^https?:\/\//i.test(uri)
          ? uri
          : uri.startsWith('/')
            ? `${finalTarget.origin}${uri}`
            : `${base}${uri}`
        return `/stream?url=${encodeURIComponent(abs)}&h=${hEncoded}`
      }
      const rewritten = text
        .replace(/URI="([^"]+)"/g, (_m, u) => `URI="${toProxy(u)}"`)
        .split('\n')
        .map((line) => {
          const trimmed = line.trim()
          if (!trimmed || trimmed.startsWith('#')) return line
          return toProxy(trimmed)
        })
        .join('\n')

      res.writeHead(200, {
        ...CORS_HEADERS,
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Cache-Control': 'no-cache',
      })
      res.end(rewritten)
      return
    }

    const outHeaders = { ...CORS_HEADERS }
    for (const key of ['content-length', 'content-range', 'accept-ranges']) {
      if (upRes.headers[key]) outHeaders[key] = upRes.headers[key]
    }
    if (!outHeaders['accept-ranges']) outHeaders['Accept-Ranges'] = 'bytes'
    outHeaders['Content-Type'] = inferContentType(ct, finalTarget.pathname)
    outHeaders['Cache-Control'] = 'public, max-age=3600'

    res.writeHead(status, outHeaders)
    upRes.pipe(res)
  } catch (err) {
    if (err instanceof Error && err.message === 'BLOCKED_URL') {
      sendJson(res, 403, { error: 'Blocked redirect target' })
      return
    }
    sendJson(res, 503, { error: 'Upstream timeout or error' })
  }
})

server.listen(PORT, '0.0.0.0', () => {
  console.log(`NyAnime relay listening on :${PORT}`)
})
