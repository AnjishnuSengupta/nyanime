/**
 * Server-side SSRF validation & safe DNS lookup utilities.
 * Ported from nyanime v3 server/utils/ssrfGuard.js.
 */
import dns from 'node:dns'
import net from 'node:net'

export class UnsafeUrlError extends Error {
  statusCode: number
  constructor(message: string, statusCode = 403) {
    super(message)
    this.name = 'UnsafeUrlError'
    this.statusCode = statusCode
  }
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
])

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal']

function parseIPv4(ip: string): number | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let num = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const octet = Number(part)
    if (octet < 0 || octet > 255) return null
    num = (num << 8) | octet
  }
  return num >>> 0
}

function isBlockedIPv4(ip: string): boolean {
  const n = parseIPv4(ip)
  if (n === null) return false
  const first = n >>> 24
  const second = (n >>> 16) & 0xff
  if (first === 0) return true // 0.0.0.0/8
  if (first === 10) return true // 10.0.0.0/8
  if (first === 100 && second >= 64 && second <= 127) return true // 100.64.0.0/10
  if (first === 127) return true // 127.0.0.0/8
  if (first === 169 && second === 254) return true // 169.254.0.0/16
  if (first === 172 && second >= 16 && second <= 31) return true // 172.16.0.0/12
  if (first === 192 && second === 0) {
    const third = (n >>> 8) & 0xff
    if (third === 0 || third === 2) return true
  }
  if (first === 192 && second === 168) return true // 192.168.0.0/16
  if (first === 198 && (second === 18 || second === 19)) return true
  if (first === 198 && second === 51 && ((n >>> 8) & 0xff) === 100) return true
  if (first === 203 && second === 0 && ((n >>> 8) & 0xff) === 113) return true
  if (first >= 224) return true
  return false
}

function isBlockedIPv6(ip: string): boolean {
  const cleaned = ip.split('%')[0].toLowerCase()
  const mappedMatch = cleaned.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mappedMatch) return isBlockedIPv4(mappedMatch[1])
  if (cleaned === '::' || cleaned === '::1') return true
  if (cleaned.startsWith('fc') || cleaned.startsWith('fd')) return true // fc00::/7
  if (/^fe[89ab]/.test(cleaned)) return true // fe80::/10
  if (cleaned.startsWith('ff')) return true // ff00::/8
  if (cleaned.startsWith('100::')) return true
  if (cleaned.startsWith('2001:db8:') || cleaned.startsWith('2001:0db8:')) return true
  return false
}

export function isBlockedIp(ip: string): boolean {
  if (!ip || typeof ip !== 'string') return true
  const trimmed = ip.trim().replace(/^\[|\]$/g, '')
  const family = net.isIP(trimmed)
  if (family === 4) return isBlockedIPv4(trimmed)
  if (family === 6) return isBlockedIPv6(trimmed)
  return true
}

function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, '')
  if (!lower) return true
  if (BLOCKED_HOSTNAMES.has(lower)) return true
  for (const suffix of BLOCKED_SUFFIXES) {
    if (lower.endsWith(suffix)) return true
  }
  if (/^\d+$/.test(lower) || /^0x[0-9a-f]+$/i.test(lower)) return true
  return false
}

export async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new UnsafeUrlError('Invalid URL parameter', 400)
  }

  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new UnsafeUrlError('Invalid URL format', 400)
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UnsafeUrlError(`Blocked URL protocol: ${parsed.protocol}`, 400)
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '')
  if (!hostname || isBlockedHostname(hostname)) {
    throw new UnsafeUrlError(`Blocked target host: ${hostname || '(empty)'}`, 403)
  }

  if (net.isIP(hostname)) {
    if (isBlockedIp(hostname)) {
      throw new UnsafeUrlError(`Blocked internal IP address: ${hostname}`, 403)
    }
    return parsed
  }

  const gDns = globalThis as {
    __nyanimeDnsCache?: Map<string, { addrs: Array<{ address: string; family: number }>; expires: number }>
  }
  const cachedDns = gDns.__nyanimeDnsCache?.get(hostname)
  if (cachedDns && cachedDns.expires > Date.now() && cachedDns.addrs.length > 0) {
    for (const rec of cachedDns.addrs) {
      if (isBlockedIp(rec.address)) {
        throw new UnsafeUrlError(`Hostname resolved to blocked IP: ${hostname}`, 403)
      }
    }
    return parsed
  }

  let records: Array<{ address: string; family: number }>
  try {
    records = await dns.promises.lookup(hostname, { all: true })
  } catch {
    return parsed
  }

  if (!records || records.length === 0) return parsed
  for (const rec of records) {
    if (isBlockedIp(rec.address)) {
      throw new UnsafeUrlError(`Hostname resolved to blocked IP: ${hostname}`, 403)
    }
  }
  return parsed
}

export function createSafeLookup(baseLookup: typeof dns.lookup = dns.lookup) {
  return function safeLookup(
    hostname: string,
    options: dns.LookupOptions | ((err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void),
    callback?: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void
  ) {
    let opts: dns.LookupOptions
    let cb: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void
    if (typeof options === 'function') {
      cb = options
      opts = {}
    } else {
      opts = options || {}
      cb = callback!
    }

    ;(baseLookup as unknown as (h: string, o: dns.LookupOptions, c: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void) => void)(
      hostname,
      opts,
      (err, address, family) => {
        if (err) return cb(err, address, family)
        if (Array.isArray(address)) {
          for (const rec of address) {
            if (isBlockedIp(rec.address)) {
              const blockedErr = Object.assign(new Error(`Blocked internal IP: ${rec.address}`), {
                code: 'ERR_SSRF_BLOCKED',
                statusCode: 403,
              })
              return cb(blockedErr, [])
            }
          }
          return cb(null, address)
        }
        if (typeof address === 'string' && isBlockedIp(address)) {
          const blockedErr = Object.assign(new Error(`Blocked internal IP: ${address}`), {
            code: 'ERR_SSRF_BLOCKED',
            statusCode: 403,
          })
          return cb(blockedErr, '', 0)
        }
        return cb(null, address, family)
      }
    )
  }
}

const ALLOWED_PROXY_HEADER_NAMES = new Set([
  'referer',
  'origin',
  'user-agent',
  'cookie',
  'accept',
  'accept-language',
])

export function sanitizeProxyHeaders(rawHeaders: unknown): Record<string, string> {
  const clean: Record<string, string> = {}
  if (!rawHeaders || typeof rawHeaders !== 'object' || Array.isArray(rawHeaders)) {
    return clean
  }
  for (const [k, v] of Object.entries(rawHeaders as Record<string, unknown>)) {
    const lower = String(k).toLowerCase().trim()
    if (!ALLOWED_PROXY_HEADER_NAMES.has(lower)) continue
    if (typeof v !== 'string') continue
    if (/[\r\n]/.test(v)) continue
    const canonical =
      lower === 'referer'
        ? 'Referer'
        : lower === 'origin'
          ? 'Origin'
          : lower === 'user-agent'
            ? 'User-Agent'
            : lower === 'cookie'
              ? 'Cookie'
              : lower === 'accept'
                ? 'Accept'
                : 'Accept-Language'
    clean[canonical] = v
  }
  return clean
}

export function isPositiveIntString(val: unknown): boolean {
  return typeof val === 'string' && /^[1-9]\d{0,9}$/.test(val)
}

export function parseByteRange(rangeHeader: string, totalSize: number): { start: number; end: number } | null {
  if (typeof rangeHeader !== 'string' || totalSize <= 0) return null
  const m = rangeHeader.match(/^bytes=(\d*)-(\d*)$/i)
  if (!m) return null
  const startRaw = m[1]
  const endRaw = m[2]
  if (startRaw === '' && endRaw === '') return null

  let start: number
  let end: number
  if (startRaw === '') {
    const suffix = Number(endRaw)
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null
    start = Math.max(0, totalSize - suffix)
    end = totalSize - 1
  } else {
    start = Number(startRaw)
    end = endRaw === '' ? totalSize - 1 : Number(endRaw)
  }

  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start ||
    start >= totalSize
  ) {
    return null
  }
  end = Math.min(end, totalSize - 1)
  return { start, end }
}
