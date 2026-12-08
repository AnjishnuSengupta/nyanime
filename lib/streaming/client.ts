/**
 * Client-side streaming & proxy URL builder and playback source orchestrator.
 */
import { reportContentBlocked } from './shield'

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
  type: 'hls' | 'mp4' | 'embed'
  isM3U8: boolean
  headers: Record<string, string>
  tracks: ClientSubtitleTrack[]
  intro?: { start: number; end: number } | null
  outro?: { start: number; end: number } | null
  provider?: string
}

function getApiBase(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim()
  return configured ? configured.replace(/\/+$/, '') : ''
}

function getProxyBase(): string {
  const configured = process.env.NEXT_PUBLIC_STREAM_PROXY_URL?.trim()
  if (configured) return configured.replace(/\/+$/, '')
  return getApiBase()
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
  forceSameOrigin = false
): string {
  if (!streamUrl) return ''
  if (streamUrl.startsWith('/stream?') || streamUrl.includes('/stream?url=')) {
    return streamUrl
  }
  if (!/^https?:\/\//i.test(streamUrl)) return streamUrl

  const merged = mergeCustomCookie(headers)
  const hParam = Object.keys(merged).length > 0 ? encodeBase64Utf8(merged) : ''
  const base = forceSameOrigin ? '' : getProxyBase()
  return `${base}/stream?url=${encodeURIComponent(streamUrl)}${hParam ? `&h=${hParam}` : ''}`
}

export function normaliseSubtitleTracks(
  raw: Array<{ lang?: string; label?: string; url?: string; file?: string }> = []
): ClientSubtitleTrack[] {
  const out: ClientSubtitleTrack[] = []
  const seen = new Set<string>()
  for (const t of raw) {
    const url = (t.url || t.file || '').trim()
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
  params: Pick<FetchPlaybackParams, 'malId' | 'episode' | 'audio'>
): ClientStreamSource | null {
  if (!params.malId || !params.episode) return null
  const lang = params.audio === 'dub' ? 'dub' : 'sub'
  const embedUrl = `https://megaplay.buzz/stream/mal/${params.malId}/${params.episode}/${lang}`
  return {
    id: `megaplay-${params.malId}-${params.episode}-${lang}`,
    label: 'Server 1',
    url: embedUrl,
    embedUrl,
    type: 'embed',
    isM3U8: false,
    headers: {},
    tracks: [],
    provider: 'megaplay',
  }
}

interface RawBackendPlaybackResponse {
  sources?: Array<{
    url?: string
    embedUrl?: string
    type?: 'hls' | 'mp4' | 'embed'
    isM3U8?: boolean
    headers?: Record<string, string>
    tracks?: Array<{ lang?: string; label?: string; url?: string; file?: string }>
    subtitleTracks?: Array<{ lang?: string; label?: string; url?: string; file?: string }>
    intro?: { start: number; end: number } | null
    outro?: { start: number; end: number } | null
    provider?: string
    providerName?: string
  }>
  tracks?: Array<{ lang?: string; label?: string; url?: string; file?: string }>
}

export async function fetchPlaybackSources(
  params: FetchPlaybackParams
): Promise<ClientStreamSource[]> {
  const qs = new URLSearchParams({
    episode: String(params.episode),
    audio: params.audio,
    isMovie: String(Boolean(params.isMovie)),
  })
  if (params.titleEn) qs.set('titleEn', params.titleEn)
  if (params.titleRo) qs.set('titleRo', params.titleRo)
  if (params.malId) qs.set('malId', String(params.malId))
  if (params.totalEpisodes) qs.set('totalEpisodes', String(params.totalEpisodes))

  const base = getApiBase()
  let res: Response
  try {
    res = await fetch(`${base}/api/anime/${params.anilistId}/playback?${qs.toString()}`, {
      signal: params.signal,
    })
  } catch (err) {
    if ((err as { name?: string })?.name !== 'AbortError') {
      reportContentBlocked('playback')
    }
    throw err
  }
  if (!res.ok) {
    throw new Error(`Playback HTTP ${res.status}`)
  }

  const data = (await res.json()) as RawBackendPlaybackResponse
  const rawSources = Array.isArray(data.sources) ? data.sources : []
  const rootTracks = normaliseSubtitleTracks(data.tracks || [])

  const mapped: ClientStreamSource[] = []
  for (let i = 0; i < rawSources.length; i++) {
    const s = rawSources[i]
    if (!s?.url) continue
    const srcTracks = normaliseSubtitleTracks([...(s.tracks || []), ...(s.subtitleTracks || [])])
    const mergedTracks = [...srcTracks]
    for (const rt of rootTracks) {
      if (!mergedTracks.some((m) => m.url === rt.url)) mergedTracks.push(rt)
    }

    const absUrl = s.url.startsWith('/') ? `${base}${s.url}` : s.url
    const absEmbed = s.embedUrl?.startsWith('/') ? `${base}${s.embedUrl}` : s.embedUrl

    mapped.push({
      id: `${s.providerName || s.provider || 'srv'}-${i}-${params.episode}-${params.audio}`,
      label: `Server ${i + 1}`,
      url: absUrl,
      directUrl: absUrl,
      embedUrl: absEmbed,
      type: s.type || (s.isM3U8 ? 'hls' : 'mp4'),
      isM3U8: Boolean(s.isM3U8 || s.type === 'hls'),
      headers: s.headers || {},
      tracks: s.type === 'embed' ? [] : mergedTracks,
      intro: s.intro ?? null,
      outro: s.outro ?? null,
      provider: s.providerName || s.provider,
    })
  }

  // Direct streams first (Server 1..N), followed by MegaPlay fallback if available
  const megaPlay = buildInstantMegaPlaySource(params)
  if (mapped.length === 0 && megaPlay) {
    return [megaPlay]
  }
  if (megaPlay) {
    mapped.push({ ...megaPlay, label: `Server ${mapped.length + 1}` })
  }
  return mapped
}
