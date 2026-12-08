/**
 * Shared HTTP & payload decoding utilities for stream providers.
 * Uses Node.js http/https with our custom DNS agent (no Sec-Fetch-* headers) + SSRF validation.
 */
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import { IS_WORKERD, customDnsLookup, streamHttpAgent, streamHttpsAgent } from '../net'
import { assertSafeExternalUrl, createSafeLookup } from '../ssrf-guard'

export const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36'

export interface ProviderFetchOptions {
  method?: string
  headers?: Record<string, string>
  body?: string | Buffer | null
  timeoutMs?: number
  signal?: AbortSignal | null
}

export interface ProviderResponse {
  ok: boolean
  status: number
  statusText: string
  url: string
  headers: http.IncomingHttpHeaders
  setCookies: string[]
  text: () => Promise<string>
  json: <T = unknown>() => Promise<T>
}

async function providerFetchViaWebFetch(
  urlStr: string,
  options: ProviderFetchOptions,
  maxRedirects: number,
  effectiveSignal: AbortSignal
): Promise<ProviderResponse> {
  const { method = 'GET', headers = {}, body = null } = options
  let currentUrl = urlStr

  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertSafeExternalUrl(currentUrl)
    const reqHeaders = new Headers({ 'User-Agent': DEFAULT_UA })
    for (const [k, v] of Object.entries(headers)) {
      if (v !== undefined) reqHeaders.set(k, v)
    }
    const fetchBody: BodyInit | undefined =
      body === null || body === undefined
        ? undefined
        : typeof body === 'string'
          ? body
          : new Uint8Array(body)
    const res = await fetch(currentUrl, {
      method,
      headers: reqHeaders,
      body: fetchBody,
      redirect: 'manual',
      signal: effectiveSignal,
    })

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location')
      if (loc && hop < maxRedirects) {
        currentUrl = new URL(loc, currentUrl).toString()
        continue
      }
    }

    const buf = Buffer.from(await res.arrayBuffer())
    const textStr = buf.toString('utf8')
    const outHeaders: http.IncomingHttpHeaders = {}
    res.headers.forEach((value, key) => {
      outHeaders[key.toLowerCase()] = value
    })
    const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie
    const setCookies =
      typeof getSetCookie === 'function'
        ? getSetCookie.call(res.headers)
        : outHeaders['set-cookie']
          ? [String(outHeaders['set-cookie'])]
          : []

    return {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText,
      url: currentUrl,
      headers: outHeaders,
      setCookies,
      text: async () => textStr,
      json: async <T = unknown>() => JSON.parse(textStr) as T,
    }
  }

  throw new Error('Too many redirects')
}

export async function providerFetch(
  urlStr: string,
  options: ProviderFetchOptions = {},
  maxRedirects = 5
): Promise<ProviderResponse> {
  const { method = 'GET', headers = {}, body = null, timeoutMs = 8000, signal = null } = options
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const effectiveSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal

  if (effectiveSignal.aborted) {
    const err = new Error('The operation was aborted')
    err.name = 'AbortError'
    throw err
  }

  if (IS_WORKERD) {
    return providerFetchViaWebFetch(urlStr, options, maxRedirects, effectiveSignal)
  }

  const url = await assertSafeExternalUrl(urlStr)
  const isHttps = url.protocol === 'https:'
  const mod = isHttps ? https : http
  const baseAgent = isHttps ? streamHttpsAgent : streamHttpAgent
  const safeLookup = createSafeLookup(customDnsLookup as typeof dns.lookup)

  return new Promise((resolve, reject) => {
    let settled = false
    const onAbort = () => {
      const err = new Error('The operation was aborted')
      err.name = 'AbortError'
      req.destroy(err)
      finishErr(err)
    }
    const finishErr = (err: unknown) => {
      if (settled) return
      settled = true
      effectiveSignal.removeEventListener('abort', onAbort)
      reject(err)
    }

    const reqHeaders: Record<string, string | number> = {
      'User-Agent': DEFAULT_UA,
      ...headers,
    }
    if (body !== null && body !== undefined && !reqHeaders['Content-Length']) {
      reqHeaders['Content-Length'] = Buffer.byteLength(body)
    }

    const req = mod.request(
      {
        hostname: url.hostname,
        port: url.port || undefined,
        path: url.pathname + url.search,
        method,
        headers: reqHeaders,
        agent: baseAgent,
        lookup: safeLookup as never,
      },
      (res) => {
        if (
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location &&
          maxRedirects > 0
        ) {
          res.resume()
          effectiveSignal.removeEventListener('abort', onAbort)
          let nextUrl: string
          try {
            nextUrl = new URL(res.headers.location, url.toString()).toString()
          } catch (e) {
            return finishErr(e)
          }
          settled = true
          providerFetch(nextUrl, options, maxRedirects - 1).then(resolve, reject)
          return
        }

        const chunks: Buffer[] = []
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)))
        res.on('end', () => {
          if (settled) return
          settled = true
          effectiveSignal.removeEventListener('abort', onAbort)
          const buf = Buffer.concat(chunks)
          const textStr = buf.toString('utf8')
          const rawSetCookie = res.headers['set-cookie']
          const setCookies = Array.isArray(rawSetCookie)
            ? rawSetCookie
            : rawSetCookie
              ? [rawSetCookie]
              : []

          resolve({
            ok: Boolean(res.statusCode && res.statusCode >= 200 && res.statusCode < 300),
            status: res.statusCode || 500,
            statusText: res.statusMessage || '',
            url: url.toString(),
            headers: res.headers,
            setCookies,
            text: async () => textStr,
            json: async <T = unknown>() => JSON.parse(textStr) as T,
          })
        })
        res.on('error', finishErr)
      }
    )

    effectiveSignal.addEventListener('abort', onAbort, { once: true })
    req.on('error', finishErr)

    if (body !== null && body !== undefined) {
      req.write(body)
    }
    req.end()
  })
}

export interface OtakuEmbedPayload {
  src?: string
  subtitles?: Array<{ src?: string; label?: string; lang?: string }>
  intro?: { start: number; end: number }
  outro?: { start: number; end: number }
}

export function decodeOtakuEmbedPayload(blob: string, key = 'otaku-embed-v1'): OtakuEmbedPayload {
  const bytes = Buffer.from(String(blob).replace(/\s/g, ''), 'base64')
  const decoded = Buffer.allocUnsafe(bytes.length)
  for (let i = 0; i < bytes.length; i++) {
    decoded[i] = bytes[i] ^ key.charCodeAt(i % key.length)
  }
  return JSON.parse(decoded.toString('utf8')) as OtakuEmbedPayload
}
