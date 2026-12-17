import { NextRequest, NextResponse } from 'next/server'
import type { IncomingMessage } from 'node:http'
import {
  DEAD_HOST_TTL_MS,
  IS_WORKERD,
  type ProxyResponse,
  deadHosts,
  discardProxyResponse,
  getRefererForHost,
  proxyRequest,
  readProxyBuffer,
} from '@/lib/streaming/net'
import { UnsafeUrlError, assertSafeExternalUrl, sanitizeProxyHeaders } from '@/lib/streaming/ssrf-guard'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Cross-Origin-Resource-Policy': 'cross-origin',
} as const

function peekFirstChunk(stream: IncomingMessage): Promise<{ first: Buffer | null; isValidTs: boolean }> {
  return new Promise((resolve, reject) => {
    const onData = (chunk: Buffer) => {
      cleanup()
      stream.pause()
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      const isTs = buf.length > 0 && buf[0] === 0x47
      const isPngWrapped =
        buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
      resolve({ first: buf, isValidTs: isTs || isPngWrapped })
    }
    const onEnd = () => {
      cleanup()
      resolve({ first: null, isValidTs: false })
    }
    const onErr = (err: Error) => {
      cleanup()
      reject(err)
    }
    const cleanup = () => {
      stream.removeListener('data', onData)
      stream.removeListener('end', onEnd)
      stream.removeListener('error', onErr)
    }
    stream.on('data', onData)
    stream.on('end', onEnd)
    stream.on('error', onErr)
  })
}

async function peekDisguisedHtmlWebBody(
  body: ReadableStream<Uint8Array>
): Promise<{ webStream: ReadableStream<Uint8Array>; isValidTs: boolean }> {
  const reader = body.getReader()
  const { done, value } = await reader.read()
  if (done || !value || value.byteLength === 0) {
    reader.releaseLock()
    return {
      webStream: new ReadableStream({ start(c) { c.close() } }),
      isValidTs: false,
    }
  }
  const isTs = value[0] === 0x47
  const isPngWrapped =
    value.byteLength >= 4 && value[0] === 0x89 && value[1] === 0x50 && value[2] === 0x4e && value[3] === 0x47

  let sentFirst = false
  const webStream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!sentFirst) {
        sentFirst = true
        controller.enqueue(value)
        return
      }
      const next = await reader.read()
      if (next.done) {
        controller.close()
        reader.releaseLock()
      } else if (next.value) {
        controller.enqueue(next.value)
      }
    },
    cancel() {
      void reader.cancel().catch(() => {})
    },
  })
  return { webStream, isValidTs: isTs || isPngWrapped }
}

function nodeStreamToWebStream(
  nodeStream: IncomingMessage,
  firstChunk: Buffer | null,
  abortSignal: AbortSignal
): ReadableStream<Uint8Array> {
  const onAbort = () => {
    nodeStream.destroy()
  }
  abortSignal.addEventListener('abort', onAbort, { once: true })

  let queuedFirst = firstChunk
  return new ReadableStream<Uint8Array>({
    start(controller) {
      if (queuedFirst) {
        controller.enqueue(new Uint8Array(queuedFirst))
        queuedFirst = null
      }
      nodeStream.on('data', (chunk: Buffer) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        try {
          controller.enqueue(new Uint8Array(buf))
          if ((controller.desiredSize ?? 1) <= 0) {
            nodeStream.pause()
          }
        } catch {
          nodeStream.destroy()
        }
      })
      nodeStream.on('end', () => {
        abortSignal.removeEventListener('abort', onAbort)
        try {
          controller.close()
        } catch {
          // ignore
        }
      })
      nodeStream.on('error', (err) => {
        abortSignal.removeEventListener('abort', onAbort)
        try {
          controller.error(err)
        } catch {
          // ignore
        }
      })
      nodeStream.resume()
    },
    pull() {
      nodeStream.resume()
    },
    cancel() {
      abortSignal.removeEventListener('abort', onAbort)
      nodeStream.destroy()
    },
  })
}

function inferDirectMediaType(upstreamContentType: string | null, pathnameValue: string): string | null {
  const ct = String(upstreamContentType || '').toLowerCase()
  const lowerPath = String(pathnameValue || '').toLowerCase()
  const isDisguisedSegmentCt =
    !ct ||
    ct.includes('application/octet-stream') ||
    ct.includes('text/vnd.trolltech.linguist') ||
    ct.includes('text/plain') ||
    ct.includes('text/html')

  if (lowerPath.endsWith('.vtt')) return 'text/vtt; charset=utf-8'
  if (lowerPath.endsWith('.srt')) return 'text/plain; charset=utf-8'
  if (lowerPath.endsWith('.key')) return 'application/octet-stream'
  if (lowerPath.endsWith('.m4s')) return 'video/iso.segment'
  if (lowerPath.endsWith('.aac')) return 'audio/aac'
  if (lowerPath.endsWith('.ts')) return 'video/mp2t'
  if (lowerPath.endsWith('.webm')) return isDisguisedSegmentCt ? 'video/webm' : upstreamContentType
  if (lowerPath.endsWith('.m4v') || lowerPath.endsWith('.mp4')) {
    return isDisguisedSegmentCt ? 'video/mp4' : upstreamContentType
  }

  if (!isDisguisedSegmentCt) return upstreamContentType
  if (/\/media\d*\/videos\//.test(lowerPath) || /\/videos\//.test(lowerPath)) return 'video/mp4'
  if (
    lowerPath.endsWith('.jpg') ||
    lowerPath.endsWith('.jpeg') ||
    lowerPath.endsWith('.png') ||
    lowerPath.endsWith('.webp') ||
    lowerPath.endsWith('.ico') ||
    lowerPath.endsWith('.gif') ||
    lowerPath.endsWith('.svg') ||
    lowerPath.endsWith('.js') ||
    lowerPath.endsWith('.css') ||
    lowerPath.endsWith('.html')
  ) {
    return 'video/mp2t'
  }
  return 'application/octet-stream'
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS })
}

export async function GET(req: NextRequest) {
  const searchParams = req.nextUrl.searchParams

  if (searchParams.has('probe')) {
    return new NextResponse(null, { status: 204, headers: CORS_HEADERS })
  }

  const targetUrl = searchParams.get('url')
  const headersParam = searchParams.get('h')

  if (!targetUrl) {
    return NextResponse.json({ error: 'Missing url parameter' }, { status: 400, headers: CORS_HEADERS })
  }

  let target: URL
  try {
    target = await assertSafeExternalUrl(targetUrl)
  } catch (err) {
    const status = err instanceof UnsafeUrlError ? err.statusCode : 400
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Invalid url parameter' },
      { status, headers: CORS_HEADERS }
    )
  }

  const deadTime = deadHosts.get(target.hostname)
  if (deadTime && Date.now() - deadTime < DEAD_HOST_TTL_MS) {
    return NextResponse.json(
      { error: 'Upstream Unreachable', reason: 'CACHED_DEAD_HOST' },
      { status: 503, headers: CORS_HEADERS }
    )
  }

  let customHeaders: Record<string, unknown> = {}
  if (headersParam) {
    try {
      customHeaders = JSON.parse(Buffer.from(headersParam, 'base64').toString('utf-8')) as Record<
        string,
        unknown
      >
    } catch {
      // Ignore malformed h parameter
    }
  }
  const safeCustomHeaders = sanitizeProxyHeaders(customHeaders)
  const referer = getRefererForHost(target.hostname, safeCustomHeaders.Referer)

  // Omit Sec-Fetch-* and sec-ch-ua headers to avoid WAF bot detection
  const upstreamHeaders: Record<string, string> = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Referer: referer,
  }
  for (const [k, v] of Object.entries(safeCustomHeaders)) {
    if (k.toLowerCase() !== 'referer') upstreamHeaders[k] = v
  }
  const range = req.headers.get('range')
  if (range) upstreamHeaders['Range'] = range

  const pathname = target.pathname.toLowerCase()
  const isM3U8File = pathname.endsWith('.m3u8')
  const isVideoSegment =
    pathname.endsWith('.ts') ||
    pathname.endsWith('.jpg') ||
    pathname.endsWith('.jpeg') ||
    pathname.endsWith('.png') ||
    pathname.endsWith('.webp') ||
    pathname.endsWith('.js') ||
    pathname.endsWith('.mp4') ||
    pathname.endsWith('.m4s') ||
    pathname.endsWith('.aac') ||
    pathname.endsWith('.key') ||
    pathname.endsWith('.vtt') ||
    pathname.endsWith('.srt') ||
    pathname.endsWith('.html')

  const proxyOpts = {
    rawWebBody: IS_WORKERD,
    cacheTtlSeconds: !isM3U8File && isVideoSegment ? 3600 : 0,
  }

  const refererCandidates = [
    'https://megacloud.blog/',
    'https://megacloud.tv/',
    'https://hianime.to/',
    'https://aniwatch.to/',
    `${target.protocol}//${target.host}/`,
  ]

  let workingReferer = referer
  let cachedM3U8Buf: Buffer | null = null
  let viaRelay = target.hostname === 'nyanime-5nwv.onrender.com'

  const tryRelayFallback = async () => {
    if (viaRelay) return null
    viaRelay = true
    try {
      const relayHeadersB64 = Buffer.from(
        JSON.stringify({ ...safeCustomHeaders, Referer: workingReferer })
      ).toString('base64')
      const relayTarget = `https://nyanime-5nwv.onrender.com/stream?url=${encodeURIComponent(target.toString())}&h=${encodeURIComponent(relayHeadersB64)}`
      const relayReqHeaders: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      }
      if (range) relayReqHeaders['Range'] = range
      const relayRes = await proxyRequest(relayTarget, relayReqHeaders, 10, proxyOpts)
      if (relayRes.ok) return relayRes
      discardProxyResponse(relayRes)
    } catch {}
    return null
  }

  try {
    let response: ProxyResponse = await proxyRequest(target.toString(), upstreamHeaders, 10, proxyOpts)
    const needsRetry =
      !response.ok || (response.contentType.toLowerCase().includes('text/html') && !pathname.endsWith('.html'))

    if (needsRetry) {
      discardProxyResponse(response)

      // Video segments already carry the verified Referer in &h=; brute-forcing extra referers adds seconds of stall
      const shouldRetryReferers = isM3U8File || !headersParam
      const maxRefRetries = shouldRetryReferers ? (isM3U8File ? 3 : 2) : 0
      for (let ri = 0; ri < Math.min(refererCandidates.length, maxRefRetries); ri++) {
        const ref = refererCandidates[ri]
        if (ref === referer) continue
        try {
          const retryResp = await proxyRequest(
            target.toString(),
            { ...upstreamHeaders, Referer: ref },
            10,
            proxyOpts
          )
          if (retryResp.ok) {
            if (isM3U8File) {
              const buf = await readProxyBuffer(retryResp)
              const trimmed = buf.toString('utf-8').replace(/^\uFEFF/, '').trim()
              if (trimmed.startsWith('#EXTM3U')) {
                response = retryResp
                cachedM3U8Buf = buf
                workingReferer = ref
                break
              }
            } else if (!retryResp.contentType.toLowerCase().includes('text/html')) {
              response = retryResp
              workingReferer = ref
              break
            } else {
              discardProxyResponse(retryResp)
            }
          } else {
            discardProxyResponse(retryResp)
          }
        } catch {
          // Ignore individual retry errors
        }
      }
    }

    if (!response.ok) {
      discardProxyResponse(response)
      // Avoid multi-second Render double-hop for individual media segments on Vercel; fail fast so ABR/player switches
      const relayRes = !isVideoSegment ? await tryRelayFallback() : null
      if (relayRes) {
        response = relayRes
      } else {
        const isCdnBlock = response.status === 403 || response.status === 429
        if (isVideoSegment && (response.status === 403 || response.status === 429 || response.status >= 500)) {
          return NextResponse.json(
            { error: 'Upstream CDN failure normalized to 503' },
            { status: 503, headers: CORS_HEADERS }
          )
        }
        return NextResponse.json(
          { error: `Upstream error: ${response.statusText}`, status: response.status, cdnBlocked: isCdnBlock },
          { status: response.status, headers: CORS_HEADERS }
        )
      }
    }

    let contentType = response.contentType || ''
    let preReadChunk: Buffer | null = null
    let preReadWebStream: ReadableStream<Uint8Array> | null = null

    if (
      contentType.toLowerCase().includes('text/html') ||
      contentType.toLowerCase().includes('application/xhtml+xml')
    ) {
      let isDisguisedTs = false
      if (pathname.endsWith('.html')) {
        try {
          if (response.webBody) {
            const peeked = await peekDisguisedHtmlWebBody(response.webBody)
            preReadWebStream = peeked.webStream
            isDisguisedTs = peeked.isValidTs
          } else {
            const peeked = await peekFirstChunk(response.stream)
            preReadChunk = peeked.first
            isDisguisedTs = peeked.isValidTs
          }
        } catch {
          isDisguisedTs = false
        }
      }
      if (!isDisguisedTs) {
        if (preReadWebStream) {
          void preReadWebStream.cancel().catch(() => {})
          preReadWebStream = null
        } else {
          discardProxyResponse(response)
        }
        const relayRes = await tryRelayFallback()
        const relayCt = (relayRes?.contentType || '').toLowerCase()
        if (relayRes && !relayCt.includes('text/html') && !relayCt.includes('application/xhtml+xml')) {
          response = relayRes
          contentType = relayRes.contentType || ''
          preReadChunk = null
          preReadWebStream = null
        } else {
          discardProxyResponse(relayRes)
          return NextResponse.json(
            { error: 'Upstream returned HTML instead of media' },
            { status: 502, headers: CORS_HEADERS }
          )
        }
      }
    }

    const isM3U8 =
      contentType.toLowerCase().includes('mpegurl') ||
      contentType.toLowerCase().includes('x-mpegurl') ||
      isM3U8File

    if (!isM3U8) {
      if (target.pathname.toLowerCase().endsWith('.srt')) {
        const srtBuffer = await readProxyBuffer(response)
        const rawText = preReadChunk
          ? Buffer.concat([preReadChunk, srtBuffer]).toString('utf-8')
          : srtBuffer.toString('utf-8')
        const vttText = 'WEBVTT\n\n' + rawText.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
        return new NextResponse(vttText, {
          status: 200,
          headers: {
            ...CORS_HEADERS,
            'Content-Type': 'text/vtt; charset=utf-8',
            'Cache-Control': 'public, max-age=3600, s-maxage=3600',
          },
        })
      }

      const outHeaders = new Headers(CORS_HEADERS)
      for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        const val = response.getHeader(h)
        if (val) outHeaders.set(h, val)
      }
      if (!outHeaders.has('Accept-Ranges')) {
        outHeaders.set('Accept-Ranges', 'bytes')
      }
      const normalizedCt = inferDirectMediaType(response.getHeader('content-type'), target.pathname)
      if (normalizedCt) outHeaders.set('Content-Type', normalizedCt)
      outHeaders.set('Cache-Control', 'public, max-age=3600, s-maxage=3600')

      const webStream =
        preReadWebStream ??
        response.webBody ??
        nodeStreamToWebStream(response.stream, preReadChunk, req.signal)
      return new NextResponse(webStream, { status: response.status, headers: outHeaders })
    }

    const buf = cachedM3U8Buf || (await readProxyBuffer(response))
    const textStr = buf.toString('utf-8')
    const trimmedM3U8 = textStr.replace(/^\uFEFF/, '').trim()

    if (!trimmedM3U8.startsWith('#EXTM3U') && !trimmedM3U8.includes('#EXT')) {
      return new NextResponse(textStr, {
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': contentType || 'text/plain' },
      })
    }

    const baseUrl = new URL('.', target.toString()).toString()
    const proxyBase = '/stream?'
    const propagatedHeaders = { ...safeCustomHeaders, Referer: workingReferer }
    const headersB64 = Buffer.from(JSON.stringify(propagatedHeaders)).toString('base64')

    const toAbsolute = (uri: string): string => {
      if (uri.startsWith('http://') || uri.startsWith('https://')) return uri
      if (uri.startsWith('/')) return `${target.origin}${uri}`
      return `${baseUrl}${uri}`
    }

    const rewriteUri = (uri: string): string => {
      if (uri.startsWith('/stream?')) return uri
      if (uri.startsWith('https://nyanime-5nwv.onrender.com/stream?')) {
        return uri.slice('https://nyanime-5nwv.onrender.com'.length)
      }
      return `${proxyBase}url=${encodeURIComponent(toAbsolute(uri))}&h=${headersB64}`
    }

    const firstPass = textStr.replace(/URI="([^"]+)"/g, (_match, uri: string) => {
      try {
        return `URI="${rewriteUri(uri)}"`
      } catch {
        return `URI="${uri}"`
      }
    })

    const rewritten = firstPass
      .split('\n')
      .map((line) => {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) return line
        return rewriteUri(trimmed)
      })
      .join('\n')

    return new NextResponse(rewritten, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Cache-Control': 'no-cache',
      },
    })
  } catch (error) {
    if (error instanceof UnsafeUrlError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode, headers: CORS_HEADERS })
    }
    const errObj = error as { code?: string; message?: string }
    const code = errObj.code || ''
    const msg = errObj.message || ''
    if (
      code === 'ENOTFOUND' ||
      code === 'ECONNREFUSED' ||
      code === 'ETIMEDOUT' ||
      code === 'EAI_AGAIN' ||
      msg === 'Request timeout'
    ) {
      deadHosts.set(target.hostname, Date.now())
      return NextResponse.json(
        { error: 'Upstream Unreachable', reason: code || 'TIMEOUT' },
        { status: 503, headers: CORS_HEADERS }
      )
    }
    return NextResponse.json({ error: 'Failed to fetch stream' }, { status: 500, headers: CORS_HEADERS })
  }
}
