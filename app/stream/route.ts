import { NextRequest, NextResponse } from 'next/server'
import type { IncomingMessage } from 'node:http'
import {
  DEAD_HOST_TTL_MS,
  bufferNodeStream,
  deadHosts,
  getRefererForHost,
  proxyRequest,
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
    cancel() {
      abortSignal.removeEventListener('abort', onAbort)
      nodeStream.destroy()
    },
  })
}

function inferDirectMediaType(upstreamContentType: string | null, pathnameValue: string): string | null {
  const ct = String(upstreamContentType || '').toLowerCase()
  const lowerPath = String(pathnameValue || '').toLowerCase()
  const isUnknownBinary = !ct || ct.includes('application/octet-stream')
  const looksLikeDirectVideoPath = /\/media\d*\/videos\//.test(lowerPath) || /\/videos\//.test(lowerPath)

  if (!isUnknownBinary) return upstreamContentType
  if (lowerPath.endsWith('.vtt')) return 'text/vtt'
  if (lowerPath.endsWith('.srt')) return 'text/plain'
  if (lowerPath.endsWith('.webm')) return 'video/webm'
  if (lowerPath.endsWith('.m4v') || lowerPath.endsWith('.mp4')) return 'video/mp4'
  if (looksLikeDirectVideoPath) return 'video/mp4'
  return upstreamContentType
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
    pathname.endsWith('.mp4') ||
    pathname.endsWith('.m4s') ||
    pathname.endsWith('.key') ||
    pathname.endsWith('.vtt') ||
    pathname.endsWith('.srt') ||
    pathname.endsWith('.html')

  const refererCandidates = [
    'https://megacloud.blog/',
    'https://megacloud.tv/',
    'https://hianime.to/',
    'https://aniwatch.to/',
    `${target.protocol}//${target.host}/`,
  ]

  let workingReferer = referer
  let cachedM3U8Buf: Buffer | null = null
  let viaRelay = target.hostname === 'backend.nyanime.qzz.io'

  const tryRelayFallback = async () => {
    if (viaRelay) return null
    viaRelay = true
    try {
      const relayHeadersB64 = Buffer.from(
        JSON.stringify({ ...safeCustomHeaders, Referer: workingReferer })
      ).toString('base64')
      const relayTarget = `https://backend.nyanime.qzz.io/stream?url=${encodeURIComponent(target.toString())}&h=${encodeURIComponent(relayHeadersB64)}`
      const relayReqHeaders: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      }
      if (range) relayReqHeaders['Range'] = range
      const relayRes = await proxyRequest(relayTarget, relayReqHeaders)
      if (relayRes.ok) return relayRes
      relayRes.stream.resume()
    } catch {}
    return null
  }

  try {
    let response = await proxyRequest(target.toString(), upstreamHeaders)
    const needsRetry =
      !response.ok || (response.contentType.toLowerCase().includes('text/html') && !pathname.endsWith('.html'))

    if (needsRetry) {
      const initialStatus = response.status
      response.stream.resume()

      const maxRefRetries = isM3U8File ? 3 : 2
      for (let ri = 0; ri < Math.min(refererCandidates.length, maxRefRetries); ri++) {
        if (ri > 0) await new Promise((r) => setTimeout(r, 300))
        const ref = refererCandidates[ri]
        try {
          const retryResp = await proxyRequest(target.toString(), { ...upstreamHeaders, Referer: ref })
          if (retryResp.ok) {
            if (isM3U8File) {
              const buf = await bufferNodeStream(retryResp.stream)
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
              retryResp.stream.resume()
            }
          } else {
            retryResp.stream.resume()
          }
        } catch {
          // Ignore individual retry errors
        }
      }

      const isRateLimited = initialStatus === 400 || initialStatus === 403 || initialStatus === 429
      if (!response.ok && isM3U8File && isRateLimited) {
        await new Promise((r) => setTimeout(r, 2000))
        try {
          const delayedResp = await proxyRequest(target.toString(), {
            ...upstreamHeaders,
            'User-Agent':
              'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
            Referer: 'https://megacloud.blog/',
          })
          if (delayedResp.ok) {
            const buf = await bufferNodeStream(delayedResp.stream)
            if (buf.toString('utf-8').replace(/^\uFEFF/, '').trim().startsWith('#EXTM3U')) {
              response = delayedResp
              cachedM3U8Buf = buf
              workingReferer = 'https://megacloud.blog/'
            }
          } else {
            delayedResp.stream.resume()
          }
        } catch {
          // Ignore
        }
      }

      if (!response.ok && isVideoSegment && isRateLimited) {
        await new Promise((r) => setTimeout(r, 1000))
        try {
          const segResp = await proxyRequest(target.toString(), upstreamHeaders)
          if (segResp.ok && !segResp.contentType.toLowerCase().includes('text/html')) {
            response = segResp
          } else {
            segResp.stream.resume()
          }
        } catch {
          // Ignore
        }
      }
    }

    if (!response.ok) {
      response.stream.resume()
      const relayRes = await tryRelayFallback()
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

    if (
      contentType.toLowerCase().includes('text/html') ||
      contentType.toLowerCase().includes('application/xhtml+xml')
    ) {
      let isDisguisedTs = false
      if (pathname.endsWith('.html')) {
        try {
          const peeked = await peekFirstChunk(response.stream)
          preReadChunk = peeked.first
          isDisguisedTs = peeked.isValidTs
        } catch {
          isDisguisedTs = false
        }
      }
      if (!isDisguisedTs) {
        response.stream.resume()
        const relayRes = await tryRelayFallback()
        const relayCt = (relayRes?.contentType || '').toLowerCase()
        if (relayRes && !relayCt.includes('text/html') && !relayCt.includes('application/xhtml+xml')) {
          response = relayRes
          contentType = relayRes.contentType || ''
          preReadChunk = null
        } else {
          if (relayRes) relayRes.stream.resume()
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
      if (pathname.endsWith('.ts') && !preReadChunk) {
        try {
          const peeked = await peekFirstChunk(response.stream)
          preReadChunk = peeked.first
          if (!peeked.isValidTs) {
            response.stream.destroy()
            return NextResponse.json(
              { error: 'Invalid MPEG-TS sync byte' },
              { status: 502, headers: CORS_HEADERS }
            )
          }
        } catch {
          return NextResponse.json(
            { error: 'Error reading segment data' },
            { status: 502, headers: CORS_HEADERS }
          )
        }
      }

      if (target.pathname.toLowerCase().endsWith('.srt')) {
        const srtBuffer = await bufferNodeStream(response.stream)
        const rawText = preReadChunk
          ? Buffer.concat([preReadChunk, srtBuffer]).toString('utf-8')
          : srtBuffer.toString('utf-8')
        const vttText = 'WEBVTT\n\n' + rawText.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
        return new NextResponse(vttText, {
          status: 200,
          headers: {
            ...CORS_HEADERS,
            'Content-Type': 'text/vtt; charset=utf-8',
            'Cache-Control': 'public, max-age=3600',
          },
        })
      }

      const outHeaders = new Headers(CORS_HEADERS)
      for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        const val = response.getHeader(h)
        if (val) outHeaders.set(h, val)
      }
      const normalizedCt = inferDirectMediaType(response.getHeader('content-type'), target.pathname)
      if (normalizedCt) outHeaders.set('Content-Type', normalizedCt)
      outHeaders.set('Cache-Control', 'public, max-age=3600')

      const webStream = nodeStreamToWebStream(response.stream, preReadChunk, req.signal)
      return new NextResponse(webStream, { status: response.status, headers: outHeaders })
    }

    const buf = cachedM3U8Buf || (await bufferNodeStream(response.stream))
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
      if (uri.startsWith('https://backend.nyanime.qzz.io/stream?')) {
        return uri.slice('https://backend.nyanime.qzz.io'.length)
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
