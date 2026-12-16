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
  if (typeof window !== 'undefined') {
    const h = window.location.hostname
    if (h === 'localhost' || h === '127.0.0.1') return ''
  }
  return CLOUD_ORIGINS.vercel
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
    const isAnikotoEmbed =
      s.provider === 'anikoto-embed' || s.providerName === 'anikoto-embed' || s.quality === 'Anikoto'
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
      label: isTorrent ? 'torrent' : isAnikotoEmbed ? 'Anikoto' : `Server ${serverNumber++}`,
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

  return mapped
}
