export interface RateLimitOptions {
  max: number
  windowMs: number
}

export interface RateLimitResult {
  allowed: boolean
  remaining: number
  retryAfterSec: number
}

interface BucketEntry {
  hits: number[]
  lastSeen: number
}

const MAX_BUCKETS = 5000
const g = globalThis as { __nyanimeRateBuckets?: Map<string, BucketEntry> }
const buckets = g.__nyanimeRateBuckets ?? new Map<string, BucketEntry>()
g.__nyanimeRateBuckets = buckets

function pruneBuckets(now: number, maxAgeMs: number) {
  if (buckets.size < MAX_BUCKETS) return
  for (const [key, entry] of buckets) {
    if (now - entry.lastSeen > maxAgeMs) buckets.delete(key)
  }
  while (buckets.size >= MAX_BUCKETS) {
    const oldest = buckets.keys().next().value
    if (oldest === undefined) break
    buckets.delete(oldest)
  }
}

export function checkRateLimit(
  key: string,
  options: RateLimitOptions,
  now = Date.now(),
): RateLimitResult {
  const { max, windowMs } = options
  const cutoff = now - windowMs
  const existing = buckets.get(key)
  const hits = existing ? existing.hits.filter((ts) => ts > cutoff) : []

  if (hits.length >= max) {
    const oldestInWindow = hits[0] ?? now
    const retryAfterSec = Math.max(1, Math.ceil((oldestInWindow + windowMs - now) / 1000))
    buckets.set(key, { hits, lastSeen: now })
    return { allowed: false, remaining: 0, retryAfterSec }
  }

  hits.push(now)
  pruneBuckets(now, Math.max(windowMs * 2, 10 * 60 * 1000))
  buckets.set(key, { hits, lastSeen: now })

  return {
    allowed: true,
    remaining: Math.max(0, max - hits.length),
    retryAfterSec: 0,
  }
}

export function getClientIp(req: Request): string {
  const cfIp = req.headers.get('cf-connecting-ip')?.trim()
  if (cfIp) return cfIp
  const realIp = req.headers.get('x-real-ip')?.trim()
  if (realIp) return realIp
  const xff = req.headers.get('x-forwarded-for')
  if (xff) {
    const first = xff.split(',')[0]?.trim()
    if (first) return first
  }
  return 'unknown'
}

export function resetRateLimitBuckets() {
  buckets.clear()
}
