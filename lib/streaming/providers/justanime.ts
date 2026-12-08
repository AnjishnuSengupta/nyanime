import { DEFAULT_UA, providerFetch } from './http'
import type { ProviderContext } from './match'
import type { ProviderStreamSource, RawSubtitleTrack } from './zokoanime'

export const name = 'justanime'
export const tier = 1

const ORIGIN = 'https://justanime.to'
const API_BASE = 'https://core.justanime.to/api'

interface JustAnimeSource {
  url?: string
  quality?: string
  isM3U8?: boolean
}

interface JustAnimeTrack {
  sources?: JustAnimeSource[]
  headers?: { Referer?: string; Origin?: string }
  subtitles?: Array<{ file?: string; url?: string; label?: string; lang?: string; kind?: string }>
}

interface JustAnimeResponse {
  sub?: JustAnimeTrack
  dub?: JustAnimeTrack
  error?: string
}

function qualityScore(label?: string): number {
  const lower = (label || '').toLowerCase()
  if (lower.includes('1080')) return 1080
  if (lower.includes('720')) return 720
  if (lower.includes('480')) return 480
  if (lower.includes('360')) return 360
  if (lower.includes('auto') || lower.includes('master')) return 900
  return 100
}

export async function resolve(context: ProviderContext): Promise<ProviderStreamSource[]> {
  const anilistId = parseInt(String(context.anilistId ?? ''), 10)
  const epNum = parseInt(String(context.episodeNumber ?? '1'), 10)
  if (!Number.isInteger(anilistId) || anilistId <= 0) {
    throw new Error('AniList ID required for JustAnime')
  }
  if (!Number.isInteger(epNum) || epNum <= 0) {
    throw new Error('Valid episode number required for JustAnime')
  }

  const audio = context.audioKind === 'dub' ? 'dub' : 'sub'
  const res = await providerFetch(`${API_BASE}/watch/${anilistId}/episode/${epNum}/megaplay`, {
    headers: {
      Accept: 'application/json',
      Origin: ORIGIN,
      Referer: `${ORIGIN}/`,
      'User-Agent': DEFAULT_UA,
    },
    timeoutMs: 7000,
    signal: context.signal,
  })
  if (!res.ok) throw new Error(`JustAnime HTTP ${res.status}`)

  const payload = (await res.json()) as JustAnimeResponse
  const track = audio === 'dub' ? payload.dub : payload.sub
  const ranked = (track?.sources || [])
    .filter((s) => Boolean(s?.url) && s.isM3U8 !== false)
    .sort((a, b) => qualityScore(b.quality) - qualityScore(a.quality))

  if (ranked.length === 0 || !ranked[0].url) {
    throw new Error(`No ${audio} stream on JustAnime for ${anilistId} ep ${epNum}`)
  }

  const referer = track?.headers?.Referer || 'https://megaplay.buzz/'
  const subtitleTracks: RawSubtitleTrack[] = []
  const seenSub = new Set<string>()
  for (const sub of track?.subtitles || []) {
    const subUrl = (sub.file || sub.url || '').trim()
    const lang = (sub.label || sub.lang || 'English').trim()
    if (!subUrl || sub.kind === 'thumbnails' || lang.toLowerCase() === 'thumbnails') continue
    if (!seenSub.has(subUrl)) {
      seenSub.add(subUrl)
      subtitleTracks.push({ lang, url: subUrl })
    }
  }

  return [
    {
      url: ranked[0].url,
      type: 'hls',
      isM3U8: true,
      headers: {
        'User-Agent': DEFAULT_UA,
        Referer: referer,
      },
      subtitleTracks,
      audioKind: audio,
      provider: name,
      tier,
    },
  ]
}
