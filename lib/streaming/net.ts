/**
 * Shared Node.js HTTP/HTTPS agents (without Sec-Fetch-* bot headers),
 * Cloudflare/Google custom DNS with in-memory cache, CDN referer routing,
 * circuit breakers, and dead-host tracking.
 */
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import os from 'node:os'
import { Readable } from 'node:stream'
import type { IncomingMessage } from 'node:http'
import { assertSafeExternalUrl, createSafeLookup } from './ssrf-guard'

export const IS_WORKERD =
  (typeof navigator !== 'undefined' && /Cloudflare-Workers/i.test(navigator.userAgent || '')) ||
  typeof (globalThis as Record<string, unknown>).WebSocketPair !== 'undefined' ||
  Boolean(
    typeof process !== 'undefined' &&
      process.versions &&
      (process.versions as Record<string, unknown>).workerd
  )

const DNS_V4 = ['1.1.1.1', '8.8.8.8', '1.0.0.1', '8.8.4.4']
const DNS_V6 = ['2606:4700:4700::1111', '2001:4860:4860::8888']

function systemHasIPv6(): boolean {
  try {
    const interfaces = os.networkInterfaces()
    for (const name of Object.keys(interfaces)) {
      for (const addr of interfaces[name] ?? []) {
        if (
          addr.family === 'IPv6' &&
          !addr.internal &&
          !addr.address.startsWith('fe80') &&
          !addr.address.startsWith('::1')
        ) {
          return true
        }
      }
    }
  } catch {
    // ignore
  }
  return false
}

const HAS_IPV6 = systemHasIPv6()
let dnsConfigured = false

export function ensureDnsConfig(): void {
  if (dnsConfigured) return
  dnsConfigured = true
  try {
    dns.setDefaultResultOrder('ipv4first')
    const servers = HAS_IPV6 ? [...DNS_V4, ...DNS_V6] : DNS_V4
    dns.setServers(servers)
  } catch {
    // Use OS defaults if custom DNS servers cannot be applied
  }
}

const DNS_CACHE_TTL_MS = 10 * 60 * 1000
const dnsCache =
  (globalThis as { __nyanimeDnsCache?: Map<string, { addrs: dns.LookupAddress[]; expires: number }> }).__nyanimeDnsCache ??
  new Map<string, { addrs: dns.LookupAddress[]; expires: number }>()
;(globalThis as { __nyanimeDnsCache?: Map<string, { addrs: dns.LookupAddress[]; expires: number }> }).__nyanimeDnsCache =
  dnsCache

function resolveWithTimeout(
  resolver: (hostname: string, cb: (err: NodeJS.ErrnoException | null, addresses: string[]) => void) => void,
  hostname: string,
  timeoutMs = 2000
): Promise<string[]> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve([]), timeoutMs)
    resolver(hostname, (err, addrs) => {
      clearTimeout(timer)
      resolve(err || !addrs ? [] : addrs)
    })
  })
}

export function customDnsLookup(
  hostname: string,
  options: dns.LookupOptions | ((err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void),
  callback?: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void
): void {
  let opts: dns.LookupOptions
  let cb: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void
  if (typeof options === 'function') {
    cb = options
    opts = {}
  } else {
    opts = options || {}
    cb = callback!
  }

  try {
    ensureDnsConfig()
    const cached = dnsCache.get(hostname)
    if (cached && cached.expires > Date.now() && cached.addrs.length > 0) {
      if (opts.all) return cb(null, cached.addrs)
      return cb(null, cached.addrs[0].address, cached.addrs[0].family)
    }

    if (opts.all) {
      // Resolve IPv4 first via Cloudflare/Google DNS; only wait for IPv6 if IPv4 fails
      resolveWithTimeout(dns.resolve4.bind(dns), hostname)
        .then(async (v4) => {
          if (v4.length > 0) {
            const results: dns.LookupAddress[] = v4.map((address) => ({ address, family: 4 }))
            dnsCache.set(hostname, { addrs: results, expires: Date.now() + DNS_CACHE_TTL_MS })
            return cb(null, results)
          }
          const v6 = HAS_IPV6 ? await resolveWithTimeout(dns.resolve6.bind(dns), hostname) : []
          if (v6.length > 0) {
            const results: dns.LookupAddress[] = v6.map((address) => ({ address, family: 6 }))
            dnsCache.set(hostname, { addrs: results, expires: Date.now() + DNS_CACHE_TTL_MS })
            return cb(null, results)
          }
          dns.lookup(hostname, { all: true }, cb as never)
        })
        .catch(() => dns.lookup(hostname, { all: true }, cb as never))
    } else {
      resolveWithTimeout(dns.resolve4.bind(dns), hostname)
        .then((v4) => {
          if (v4.length > 0) {
            dnsCache.set(hostname, {
              addrs: v4.map((address) => ({ address, family: 4 })),
              expires: Date.now() + DNS_CACHE_TTL_MS,
            })
            return cb(null, v4[0], 4)
          }
          dns.lookup(hostname, opts, cb as never)
        })
        .catch(() => dns.lookup(hostname, opts, cb as never))
    }
  } catch {
    dns.lookup(hostname, opts, cb as never)
  }
}

const agentOptions: https.AgentOptions = {
  lookup: customDnsLookup as never,
  keepAlive: true,
  keepAliveMsecs: 30000,
  maxSockets: 32,
  autoSelectFamily: true,
  autoSelectFamilyAttemptTimeout: 1500,
}

export const streamHttpAgent = IS_WORKERD ? (undefined as unknown as http.Agent) : new http.Agent(agentOptions)
export const streamHttpsAgent = IS_WORKERD ? (undefined as unknown as https.Agent) : new https.Agent(agentOptions)

let globalAgentsInstalled = false
export function initGlobalNetworkAgents(): void {
  if (IS_WORKERD) return
  ensureDnsConfig()
  if (globalAgentsInstalled) return
  globalAgentsInstalled = true
  try {
    http.globalAgent = streamHttpAgent
    https.globalAgent = streamHttpsAgent
  } catch {
    // Edge runtimes expose read-only global agents
  }
}

const MEGACLOUD_DOMAINS = [
  'megacloud', 'haildrop', 'rapid-cloud', 'megaup',
  'lightningspark', 'sunshinerays', 'surfparadise',
  'moonjump', 'skydrop', 'wetransfer', 'bicdn',
  'bcdn', 'b-cdn', 'bunny', 'mcloud', 'fogtwist',
  'statics', 'mgstatics', 'lasercloud', 'cloudrax',
  'stormshade', 'thunderwave', 'raincloud', 'snowfall',
  'rainveil', 'thunderstrike', 'sunburst', 'clearskyline',
  'crimsonstorm', 'netmagcdn',
]

export function getRefererForHost(hostname: string, customReferer?: string): string {
  if (customReferer) return customReferer
  const host = hostname.toLowerCase()
  if (MEGACLOUD_DOMAINS.some((domain) => host.includes(domain))) return 'https://megacloud.blog/'
  if (host.includes('hianime') || host.includes('aniwatch')) return 'https://hianime.to/'
  if (host.includes('zokoanime')) return 'https://zokoanime.video/'
  if (host.includes('anv.to')) return 'https://anv.to/'
  if (host.includes('shonen.to')) return 'https://shonen.to/'
  if (host.includes('animeheaven')) return 'https://animeheaven.me/'
  return 'https://megacloud.blog/'
}

export interface ProxyResponse {
  ok: boolean
  status: number
  statusText: string
  contentType: string
  getHeader: (name: string) => string | null
  stream: IncomingMessage
  webBody?: ReadableStream<Uint8Array> | null
}

export interface ProxyRequestOptions {
  /** Keep raw Web ReadableStream in Cloudflare Workers without Readable.fromWeb overhead. */
  rawWebBody?: boolean
  /** Edge cache TTL (seconds) for immutable upstream segments in Workers. */
  cacheTtlSeconds?: number
}

export function discardProxyResponse(res: ProxyResponse | null | undefined): void {
  if (!res) return
  try {
    if (res.webBody && !res.webBody.locked) {
      void res.webBody.cancel().catch(() => {})
      return
    }
    res.stream.resume()
  } catch {
    // ignore cleanup errors
  }
}

export async function readProxyBuffer(res: ProxyResponse, limit = 25 * 1024 * 1024): Promise<Buffer> {
  if (res.webBody) {
    const reader = res.webBody.getReader()
    const chunks: Buffer[] = []
    let totalSize = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value && value.byteLength > 0) {
          const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength)
          chunks.push(buf)
          totalSize += buf.length
          if (totalSize >= limit) break
        }
      }
    } finally {
      reader.releaseLock()
    }
    return Buffer.concat(chunks)
  }
  return bufferNodeStream(res.stream, limit)
}

async function proxyViaFetch(
  urlStr: string,
  headers: Record<string, string>,
  maxRedirects = 10,
  options: ProxyRequestOptions = {}
): Promise<ProxyResponse> {
  let currentUrl = urlStr
  const hasRange = Object.keys(headers).some((k) => k.toLowerCase() === 'range')
  const cacheTtl = !hasRange && options.cacheTtlSeconds && options.cacheTtlSeconds > 0 ? options.cacheTtlSeconds : 0

  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertSafeExternalUrl(currentUrl)
    const init: RequestInit & { cf?: Record<string, unknown> } = {
      method: 'GET',
      headers,
      redirect: 'manual',
    }
    if (cacheTtl > 0) {
      init.cf = {
        cacheEverything: true,
        cacheTtlByStatus: {
          '200-299': cacheTtl,
          '404': 5,
          '500-599': 0,
        },
      }
    }
    const res = await fetch(currentUrl, init)
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location')
      if (loc && hop < maxRedirects) {
        try {
          await res.body?.cancel()
        } catch {}
        currentUrl = new URL(loc, currentUrl).toString()
        continue
      }
    }
    if (options.rawWebBody) {
      return {
        ok: res.ok,
        status: res.status,
        statusText: res.statusText,
        contentType: res.headers.get('content-type') || '',
        getHeader: (name: string) => res.headers.get(name),
        stream: Readable.from([]) as unknown as IncomingMessage,
        webBody: res.body,
      }
    }
    const stream = res.body
      ? (Readable.fromWeb(res.body as never) as unknown as IncomingMessage)
      : (Readable.from([]) as unknown as IncomingMessage)
    return {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText,
      contentType: res.headers.get('content-type') || '',
      getHeader: (name: string) => res.headers.get(name),
      stream,
    }
  }
  throw new Error('Too many redirects')
}

export async function proxyRequest(
  urlStr: string,
  headers: Record<string, string>,
  maxRedirects = 10,
  options?: ProxyRequestOptions
): Promise<ProxyResponse> {
  if (IS_WORKERD) {
    return proxyViaFetch(urlStr, headers, maxRedirects, options)
  }
  const url = await assertSafeExternalUrl(urlStr)
  return new Promise((resolve, reject) => {
    const isHttps = url.protocol === 'https:'
    const mod = isHttps ? https : http
    const baseAgent = isHttps ? streamHttpsAgent : streamHttpAgent
    const safeLookup = createSafeLookup(customDnsLookup as typeof dns.lookup)

    const req = mod.request(
      {
        hostname: url.hostname,
        port: url.port || undefined,
        path: url.pathname + url.search,
        method: 'GET',
        headers,
        agent: baseAgent,
        lookup: safeLookup as never,
      },
      (incomingRes) => {
        if (
          incomingRes.statusCode &&
          incomingRes.statusCode >= 300 &&
          incomingRes.statusCode < 400 &&
          incomingRes.headers.location &&
          maxRedirects > 0
        ) {
          incomingRes.resume()
          let redirectUrl: string
          try {
            redirectUrl = new URL(incomingRes.headers.location, urlStr).toString()
          } catch (err) {
            return reject(err)
          }
          proxyRequest(redirectUrl, headers, maxRedirects - 1).then(resolve, reject)
          return
        }

        const ct = incomingRes.headers['content-type']
        resolve({
          ok: Boolean(incomingRes.statusCode && incomingRes.statusCode >= 200 && incomingRes.statusCode < 300),
          status: incomingRes.statusCode || 500,
          statusText: incomingRes.statusMessage || '',
          contentType: Array.isArray(ct) ? ct[0] || '' : ct || '',
          getHeader: (name: string) => {
            const val = incomingRes.headers[name.toLowerCase()]
            return Array.isArray(val) ? val[0] || null : val || null
          },
          stream: incomingRes,
        })
      }
    )

    req.on('error', reject)
    req.setTimeout(45000, () => {
      req.destroy(new Error('Request timeout'))
    })
    req.end()
  })
}

export async function bufferNodeStream(stream: IncomingMessage, limit = 25 * 1024 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = []
  let totalSize = 0
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    chunks.push(buf)
    totalSize += buf.length
    if (totalSize >= limit) break
  }
  return Buffer.concat(chunks)
}

export const DEAD_HOST_TTL_MS = 10 * 60 * 1000
export const deadHosts = new Map<string, number>()

export interface CircuitState {
  failures: number
  openUntil: number | null
}

const circuitBreakers = new Map<string, CircuitState>()

export function isCircuitOpen(provider: string): boolean {
  const cb = circuitBreakers.get(provider)
  if (!cb) return false
  if (cb.openUntil && Date.now() < cb.openUntil) return true
  if (cb.openUntil && Date.now() >= cb.openUntil) {
    circuitBreakers.set(provider, { failures: 0, openUntil: null })
    return false
  }
  return false
}

export function recordProviderSuccess(provider: string): void {
  circuitBreakers.set(provider, { failures: 0, openUntil: null })
}

export function recordProviderFailure(provider: string): void {
  const cb = circuitBreakers.get(provider) || { failures: 0, openUntil: null }
  cb.failures += 1
  if (cb.failures >= 3) {
    cb.openUntil = Date.now() + 5 * 60 * 1000
  }
  circuitBreakers.set(provider, cb)
}

export function getCircuitStatusSnapshot(): Record<string, { status: string; failures: number }> {
  const out: Record<string, { status: string; failures: number }> = {}
  for (const [provider, cb] of circuitBreakers.entries()) {
    out[provider] = {
      status: cb.openUntil && Date.now() < cb.openUntil ? 'open' : 'closed',
      failures: cb.failures,
    }
  }
  return out
}
