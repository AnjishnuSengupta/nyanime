/**
 * Client-side streaming & proxy URL builder and playback source orchestrator.
 */
import { reportContentBlocked } from './shield'
import {
  CLOUD_ORIGINS,
  fetchPool,
  getStreamProxyOrigins,
  markOriginUnhealthy,
  warmRenderBackend as warmRenderPool,
} from '@/lib/cloud-pool'

export interface ClientSubtitleTrack {
  lang: string
  url: string
}

export interface ClientStreamSource {
  id: string
  label: string
  url: string
  directUrl?: string
  embedUrl?: string
  type: 'hls' | 'mp4' | 'embed' | 'torrent'
  isM3U8: boolean
  headers: Record<string, string>
  tracks: ClientSubtitleTrack[]
  intro?: { start: number; end: number } | null
  outro?: { start: number; end: number } | null
  provider?: string
}

function getApiBase(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim()
  if (configured) return configured.replace(/\/+$/, '')
  return ''
}

function getProxyBase(): string {
  const configured = process.env.NEXT_PUBLIC_STREAM_PROXY_URL?.trim()
  if (configured) return configured.replace(/\/+$/, '')
  return getStreamProxyOrigins()[0] ?? ''
}

function encodeBase64Utf8(obj: unknown): string {
  try {
    const json = JSON.stringify(obj)
    const bytes = new TextEncoder().encode(json)
    let bin = ''
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i])
    }
    return btoa(bin)
  } catch {
    return ''
  }
}

function mergeCustomCookie(headers: Record<string, string> = {}): Record<string, string> {
  if (typeof window === 'undefined') return headers
  try {
    const savedCookie = window.localStorage.getItem('nyanime.hlsCookie')?.trim()
    if (!savedCookie) return headers
    const next = { ...headers }
    const existingKey = Object.keys(next).find((k) => k.toLowerCase() === 'cookie')
    if (existingKey) {
      next[existingKey] = `${next[existingKey]}; ${savedCookie}`
    } else {
      next.Cookie = savedCookie
    }
    return next
  } catch {
    return headers
  }
}

export function toProxiedStreamUrl(
  streamUrl: string,
  headers?: Record<string, string>,
  forceSameOrigin = false,
  overrideOrigin?: string
): string {
  if (!streamUrl) return ''
  if (streamUrl.includes('/torrent-stream')) {
    return streamUrl
  }
  if (streamUrl.startsWith('/stream?') || streamUrl.includes('/stream?url=')) {
    if (!overrideOrigin) return streamUrl
    const inner = unwrapRelayStreamUrl(streamUrl, headers)
    if (inner.url && /^https?:\/\//i.test(inner.url)) {
      streamUrl = inner.url
      headers = { ...inner.headers, ...headers }
    } else {
      return streamUrl
    }
  }
  if (!/^https?:\/\//i.test(streamUrl)) return streamUrl

  const merged = mergeCustomCookie(headers)
  const hParam = Object.keys(merged).length > 0 ? encodeBase64Utf8(merged) : ''
  const base =
    typeof overrideOrigin === 'string'
      ? overrideOrigin.replace(/\/+$/, '')
      : forceSameOrigin
      ? ''
      : getProxyBase()
  return `${base}/stream?url=${encodeURIComponent(streamUrl)}${hParam ? `&h=${hParam}` : ''}`
}

export function normaliseSubtitleTracks(
  raw:
    | Array<{ lang?: string; label?: string; url?: string; file?: string }>
    | { tracks?: Array<{ lang?: string; label?: string; url?: string; file?: string }> } = []
): ClientSubtitleTrack[] {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.tracks) ? raw.tracks : []
  const out: ClientSubtitleTrack[] = []
  const seen = new Set<string>()
  for (const t of list) {
    let url = (t.url || t.file || '').trim()
    if (url.startsWith('/stream?') || url.includes('/stream?url=')) {
      url = unwrapRelayStreamUrl(url).url
    }
    const lang = (t.lang || t.label || 'English').trim()
    if (!url || url.includes('thumbnails') || lang.toLowerCase() === 'thumbnails') continue
    if (!seen.has(url)) {
      seen.add(url)
      out.push({ lang, url })
    }
  }
  return out
}

export interface FetchPlaybackParams {
  anilistId: number
  malId?: number | null
  titleEn?: string | null
  titleRo?: string | null
  episode: number
  totalEpisodes?: number | null
  audio: 'sub' | 'dub'
  isMovie?: boolean
  signal: AbortSignal
}

export function buildInstantMegaPlaySource(
  _params: Pick<FetchPlaybackParams, 'malId' | 'episode' | 'audio'>
): ClientStreamSource | null {
  // Legacy MegaPlay /stream/mal/* now returns HTTP 410 Gone; never auto-fallback to dead 410 embeds.
  return null
}

interface RawBackendPlaybackResponse {
  sources?: Array<{
    url?: string
    embedUrl?: string
    quality?: string
    type?: 'hls' | 'mp4' | 'embed' | 'torrent'
    isM3U8?: boolean
    headers?: Record<string, string>
    tracks?: Array<{ lang?: string; label?: string; url?: string; file?: string }>
    subtitleTracks?: Array<{ lang?: string; label?: string; url?: string; file?: string }>
    intro?: { start: number; end: number } | null
    outro?: { start: number; end: number } | null
    provider?: string
    providerName?: string
  }>
  tracks?:
    | Array<{ lang?: string; label?: string; url?: string; file?: string }>
    | { tracks?: Array<{ lang?: string; label?: string; url?: string; file?: string }> }
}

const RELAY_BACKEND_BASE = CLOUD_ORIGINS.render
const PLAYBACK_CACHE_PREFIX = 'nyanime.pb.v1:'
const PLAYBACK_CACHE_TTL_MS = 5 * 60 * 1000
const STREAM_HOST_COOLDOWN_MS = 10 * 60 * 1000
const WORKING_PROVIDER_KEY = 'nyanime.fastProvider'

const failedStreamHosts = new Map<string, number>()
const playbackMemCache = new Map<string, { sources: ClientStreamSource[]; ts: number }>()
const playbackInFlight = new Map<string, Promise<ClientStreamSource[]>>()

function getHostKey(url: string): string {
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return ''
  }
}

export function reportStreamHostFailed(rawUrl: string, statusCode?: number): void {
  if (statusCode && statusCode !== 403 && statusCode !== 429 && statusCode < 500) return
  const host = getHostKey(rawUrl)
  if (!host) return
  failedStreamHosts.set(host, Date.now() + STREAM_HOST_COOLDOWN_MS)
}

export function isStreamHostCoolingDown(rawUrl: string): boolean {
  const host = getHostKey(rawUrl)
  if (!host) return false
  const until = failedStreamHosts.get(host)
  return Boolean(until && Date.now() < until)
}

export function reportWorkingProvider(provider?: string): void {
  if (!provider || typeof window === 'undefined') return
  try {
    window.sessionStorage.setItem(WORKING_PROVIDER_KEY, provider)
  } catch {
    // Ignore storage quota errors
  }
}

function getWorkingProvider(): string {
  if (typeof window === 'undefined') return ''
  try {
    return window.sessionStorage.getItem(WORKING_PROVIDER_KEY) || ''
  } catch {
    return ''
  }
}

function sortSourcesForFastStart(sources: ClientStreamSource[]): ClientStreamSource[] {
  if (sources.length <= 1) return sources
  const preferred = getWorkingProvider()
  const nonTorrent = sources.filter((s) => s.type !== 'torrent')
  const torrents = sources.filter((s) => s.type === 'torrent')

  const ranked = nonTorrent.map((src, idx) => {
    const cooled = isStreamHostCoolingDown(src.directUrl || src.url)
    const isPref = preferred && src.provider === preferred
    const weight = (cooled ? 200 : 0) + (isPref ? -50 : 0) + idx
    return { src, weight }
  })
  ranked.sort((a, b) => a.weight - b.weight)

  let serverNum = 1
  const ordered = ranked.map(({ src }) => ({
    ...src,
    label: `Server ${serverNum++}`,
  }))
  return [...ordered, ...torrents]
}

function readPlaybackCache(key: string): ClientStreamSource[] | null {
  const mem = playbackMemCache.get(key)
  if (mem && Date.now() - mem.ts < PLAYBACK_CACHE_TTL_MS) return mem.sources
  if (typeof window === 'undefined') return null
  try {
    const raw = window.sessionStorage.getItem(PLAYBACK_CACHE_PREFIX + key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { sources?: ClientStreamSource[]; ts?: number }
    if (Array.isArray(parsed.sources) && parsed.ts && Date.now() - parsed.ts < PLAYBACK_CACHE_TTL_MS) {
      playbackMemCache.set(key, { sources: parsed.sources, ts: parsed.ts })
      return parsed.sources
    }
  } catch {
    // Ignore parse/storage errors
  }
  return null
}

function writePlaybackCache(key: string, sources: ClientStreamSource[]): void {
  if (!sources.length) return
  const entry = { sources, ts: Date.now() }
  playbackMemCache.set(key, entry)
  if (playbackMemCache.size > 40) {
    const oldest = playbackMemCache.keys().next().value
    if (oldest !== undefined) playbackMemCache.delete(oldest)
  }
  if (typeof window === 'undefined') return
  try {
    window.sessionStorage.setItem(PLAYBACK_CACHE_PREFIX + key, JSON.stringify(entry))
  } catch {
    // Storage full
  }
}

export function warmRelayBackend(): void {
  warmRenderPool()
}

function unwrapRelayStreamUrl(rawUrl: string, rawHeaders?: Record<string, string>) {
  let url = rawUrl
  let headers = rawHeaders || {}
  try {
    const parsed = new URL(rawUrl, RELAY_BACKEND_BASE)
    if (parsed.pathname === '/stream' && parsed.searchParams.get('url')) {
      url = parsed.searchParams.get('url')!
      const hParam = parsed.searchParams.get('h')
      if (hParam) {
        const pad = hParam.replace(/-/g, '+').replace(/_/g, '/')
        const decoded = JSON.parse(atob(pad)) as Record<string, string>
        if (decoded && typeof decoded === 'object') headers = decoded
      }
    } else if (parsed.pathname === '/api/torrent-stream' || parsed.pathname === '/torrent-stream') {
      url = `${RELAY_BACKEND_BASE}${parsed.pathname}${parsed.search}`
    }
  } catch {
    // Keep rawUrl if URL parsing fails
  }
  return { url, headers }
}

export async function fetchPlaybackSources(
  params: FetchPlaybackParams
): Promise<ClientStreamSource[]> {
  warmRelayBackend()
  const cacheKey = `${params.anilistId}:${params.episode}:${params.audio}:${params.isMovie ? '1' : '0'}`
  const cached = readPlaybackCache(cacheKey)
  if (cached && cached.length > 0) {
    return sortSourcesForFastStart(cached)
  }

  const existing = playbackInFlight.get(cacheKey)
  if (existing && !params.signal.aborted) {
    return existing.then((res) => sortSourcesForFastStart(res))
  }

  const qs = new URLSearchParams({
    episode: String(params.episode),
    audio: params.audio,
    isMovie: String(Boolean(params.isMovie)),
  })
  if (params.titleEn) qs.set('titleEn', params.titleEn)
  if (params.titleRo) qs.set('titleRo', params.titleRo)
  if (params.malId) qs.set('malId', String(params.malId))
  if (params.totalEpisodes) qs.set('totalEpisodes', String(params.totalEpisodes))

  const playbackPath = `/api/anime/${params.anilistId}/playback?${qs.toString()}`
  const loadPromise = (async () => {
    let data: RawBackendPlaybackResponse | null = null
    let lastErr: unknown = null
    let sourceOrigin = ''

    try {
      const res = await fetchPool(playbackPath, {
        kind: 'playback',
        signal: params.signal,
      })
      if (!res.ok) {
        lastErr = new Error(`Playback HTTP ${res.status}`)
      } else {
        data = (await res.json()) as RawBackendPlaybackResponse
        if (res.url) {
          try {
            sourceOrigin = new URL(res.url).origin
          } catch {
            sourceOrigin = getApiBase()
          }
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') throw err
      lastErr = err
      markOriginUnhealthy(getApiBase())
    }

    const fromRelay = sourceOrigin === RELAY_BACKEND_BASE
    const base = sourceOrigin || getApiBase()

    if (!data) {
      reportContentBlocked('playback')
      throw (lastErr instanceof Error ? lastErr : new Error('Playback request failed'))
    }

    const rawSources = Array.isArray(data.sources) ? data.sources : []
    const rootTracks = normaliseSubtitleTracks(data.tracks ?? [])

    const mapped: ClientStreamSource[] = []
    let serverNumber = 1
    for (let i = 0; i < rawSources.length; i++) {
      const s = rawSources[i]
      if (!s?.url || String(s.url).includes('megaplay.buzz/stream/mal/')) continue
      const isTorrent = s.type === 'torrent' || s.quality === 'torrent' || s.providerName === 'torrent'
      const srcTracks = normaliseSubtitleTracks([...(s.tracks || []), ...(s.subtitleTracks || [])])
      const mergedTracks = [...srcTracks]
      for (const rt of rootTracks) {
        if (!mergedTracks.some((m) => m.url === rt.url)) mergedTracks.push(rt)
      }

      const unwrapped = fromRelay ? unwrapRelayStreamUrl(s.url, s.headers) : { url: s.url, headers: s.headers || {} }
      const absUrl = unwrapped.url.startsWith('/') ? `${base}${unwrapped.url}` : unwrapped.url
      const absEmbed = s.embedUrl?.startsWith('/') ? `${base}${s.embedUrl}` : s.embedUrl

      mapped.push({
        id: `${isTorrent ? 'torrent' : s.providerName || s.provider || 'srv'}-${i}-${params.episode}-${params.audio}`,
        label: isTorrent ? 'torrent' : `Server ${serverNumber++}`,
        url: absUrl,
        directUrl: absUrl,
        embedUrl: absEmbed,
        type: isTorrent ? 'torrent' : s.type || (s.isM3U8 ? 'hls' : 'mp4'),
        isM3U8: !isTorrent && Boolean(s.isM3U8 || s.type === 'hls'),
        headers: unwrapped.headers,
        tracks: s.type === 'embed' ? [] : mergedTracks,
        intro: s.intro ?? null,
        outro: s.outro ?? null,
        provider: isTorrent ? 'torrent' : s.providerName || s.provider,
      })
    }

    if (mapped.length > 0) writePlaybackCache(cacheKey, mapped)
    return mapped
  })().finally(() => {
    playbackInFlight.delete(cacheKey)
  })

  playbackInFlight.set(cacheKey, loadPromise)
  return loadPromise.then((res) => sortSourcesForFastStart(res))
}

/**
 * Silent low-priority prefetch for the next episode so auto-next / manual next starts instantly.
 */
export function prefetchPlaybackSources(params: Omit<FetchPlaybackParams, 'signal'>): void {
  if (typeof window === 'undefined') return
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  if (conn?.saveData) return
  const cacheKey = `${params.anilistId}:${params.episode}:${params.audio}:${params.isMovie ? '1' : '0'}`
  if (readPlaybackCache(cacheKey) || playbackInFlight.has(cacheKey)) return
  const controller = new AbortController()
  void fetchPlaybackSources({ ...params, signal: controller.signal }).catch(() => {})
}
