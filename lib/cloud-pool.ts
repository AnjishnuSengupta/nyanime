'use client'

export const CLOUD_ORIGINS = {
  vercel: 'https://nyanime-v2.vercel.app',
  render: 'https://nyanime-5nwv.onrender.com',
  cfStreamEdge: 'https://nyanime-stream-edge.anjishnusengupta947.workers.dev',
  cfWatchParty: 'https://nyanime-watch-party.anjishnusengupta947.workers.dev',
} as const

const COOLDOWN_MS = 90_000
const HEALTH_TTL_MS = 4 * 60_000

const cooldownUntil = new Map<string, number>()
let rrCounter = 0
let renderWarm = false
let lastRenderPingAt = 0
let renderPingInFlight: Promise<boolean> | null = null

export function markOriginUnhealthy(origin: string): void {
  if (!origin) return
  cooldownUntil.set(origin, Date.now() + COOLDOWN_MS)
}

export function isOriginHealthy(origin: string): boolean {
  const until = cooldownUntil.get(origin)
  return !until || Date.now() > until
}

export function warmRenderBackend(): void {
  if (typeof window === 'undefined') return
  const now = Date.now()
  if (now - lastRenderPingAt < HEALTH_TTL_MS || renderPingInFlight) return
  lastRenderPingAt = now
  renderPingInFlight = fetch(`${CLOUD_ORIGINS.render}/health`, {
    method: 'GET',
    mode: 'cors',
    keepalive: true,
    signal: AbortSignal.timeout(8000),
  })
    .then((res) => {
      renderWarm = res.ok
      if (!res.ok) markOriginUnhealthy(CLOUD_ORIGINS.render)
      return res.ok
    })
    .catch(() => {
      renderWarm = false
      return false
    })
    .finally(() => {
      renderPingInFlight = null
    })
}

function isLocalBrowser(): boolean {
  if (typeof window === 'undefined') return false
  const h = window.location.hostname
  return h === 'localhost' || h === '127.0.0.1'
}

/**
 * Pick an ordered list of direct stream proxy origins so heavy HLS segment traffic
 * spreads evenly across Render, Vercel, and Cloudflare Stream Edge Direct
 * without double-invoking Cloudflare Pages _worker.js.
 */
export function getStreamProxyOrigins(): string[] {
  if (isLocalBrowser()) return ['']

  const configured = process.env.NEXT_PUBLIC_STREAM_PROXY_URL?.trim().replace(/\/+$/, '')
  if (configured) return [configured, CLOUD_ORIGINS.vercel, CLOUD_ORIGINS.cfStreamEdge]

  warmRenderBackend()

  const candidates: string[] = []
  if (renderWarm && isOriginHealthy(CLOUD_ORIGINS.render)) {
    // Rotate Render -> Vercel -> direct CF Stream Edge
    const shift = rrCounter++ % 3
    const ordered = [CLOUD_ORIGINS.render, CLOUD_ORIGINS.vercel, CLOUD_ORIGINS.cfStreamEdge]
    for (let i = 0; i < ordered.length; i++) {
      const origin = ordered[(i + shift) % ordered.length]
      if (isOriginHealthy(origin)) candidates.push(origin)
    }
  } else {
    // Alternate directly between Vercel and CF Stream Edge while Render wakes up
    const shift = rrCounter++ % 2
    const ordered = [CLOUD_ORIGINS.vercel, CLOUD_ORIGINS.cfStreamEdge]
    for (let i = 0; i < ordered.length; i++) {
      const origin = ordered[(i + shift) % ordered.length]
      if (isOriginHealthy(origin)) candidates.push(origin)
    }
  }

  return candidates.length > 0
    ? candidates
    : [CLOUD_ORIGINS.vercel, CLOUD_ORIGINS.cfStreamEdge, CLOUD_ORIGINS.render]
}

export type PoolRouteKind = 'playback' | 'next-only'

/**
 * Fetch an API path directly from multi-cloud origins (Vercel + Render),
 * falling back to same-origin only when direct origins fail or are blocked.
 */
export async function fetchPool(
  path: string,
  init: RequestInit & { kind?: PoolRouteKind; preferSameOrigin?: boolean } = {}
): Promise<Response> {
  const { kind = 'next-only', preferSameOrigin = false, ...fetchInit } = init
  const cleanPath = path.startsWith('/') ? path : `/${path}`

  if (isLocalBrowser() || preferSameOrigin) {
    return fetch(cleanPath, fetchInit)
  }

  const configuredApi = process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/+$/, '')
  if (configuredApi) {
    return fetch(`${configuredApi}${cleanPath}`, fetchInit)
  }

  const origins: string[] = []
  if (kind === 'playback') {
    warmRenderBackend()
    const pair =
      renderWarm && isOriginHealthy(CLOUD_ORIGINS.render) && rrCounter++ % 2 === 1
        ? [CLOUD_ORIGINS.render, CLOUD_ORIGINS.vercel]
        : [CLOUD_ORIGINS.vercel, CLOUD_ORIGINS.render]
    for (const o of pair) {
      if (isOriginHealthy(o)) origins.push(o)
    }
  } else if (isOriginHealthy(CLOUD_ORIGINS.vercel)) {
    origins.push(CLOUD_ORIGINS.vercel)
  }

  // Last-resort same-origin fallback (e.g. strict cross-origin content blockers)
  if (!origins.includes('')) {
    origins.push('')
  }

  let lastResponse: Response | null = null
  let lastError: unknown = null

  for (const origin of origins) {
    if (fetchInit.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }
    try {
      const res = await fetch(`${origin}${cleanPath}`, fetchInit)
      if (res.status >= 500 || res.status === 429) {
        if (origin) markOriginUnhealthy(origin)
        lastResponse = res
        continue
      }
      return res
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') throw err
      if (origin) markOriginUnhealthy(origin)
      lastError = err
    }
  }

  if (lastResponse) return lastResponse
  throw (lastError instanceof Error ? lastError : new Error('All cloud origins failed'))
}

export function getMediaProxyFallbackUrl(originalSrc: string): string {
  const encoded = encodeURIComponent(originalSrc)
  if (isLocalBrowser()) return `/api/media?src=${encoded}`
  return `${CLOUD_ORIGINS.vercel}/api/media?src=${encoded}`
}
