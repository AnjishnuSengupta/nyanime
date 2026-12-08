import { DEFAULT_UA, decodeOtakuEmbedPayload, providerFetch } from './http'
import type { ProviderContext } from './match'

export interface RawSubtitleTrack {
  lang: string
  url: string
}

export interface ProviderStreamSource {
  url: string
  embedUrl?: string
  type: 'hls' | 'mp4' | 'embed' | 'torrent'
  isM3U8: boolean
  headers: Record<string, string>
  subtitleTracks: RawSubtitleTrack[]
  intro?: { start: number; end: number } | null
  outro?: { start: number; end: number } | null
  audioKind: 'sub' | 'dub'
  provider: string
  providerName?: string
  tier: number
  score?: number
  latency?: number
  quality?: string
  tracks?: RawSubtitleTrack[]
}

export const name = 'zokoanime'
export const tier = 1

const BASE_URL = 'https://zokoanime.video/'

export async function resolve(context: ProviderContext): Promise<ProviderStreamSource[]> {
  const { malId, episodeNumber = 1, audioKind = 'sub', signal } = context
  const numericMalId = parseInt(String(malId ?? ''), 10)
  const epNum = parseInt(String(episodeNumber), 10)
  if (!Number.isInteger(numericMalId) || numericMalId <= 0) {
    throw new Error('MAL ID required for ZokoAnime')
  }
  if (!Number.isInteger(epNum) || epNum <= 0) {
    throw new Error('Valid episode number required for ZokoAnime')
  }

  const audio = audioKind === 'dub' ? 'dub' : 'sub'
  const streamUrl = `${BASE_URL}stream/mal/${numericMalId}/${epNum}/${audio}`

  const res = await providerFetch(streamUrl, {
    headers: { 'User-Agent': DEFAULT_UA, Referer: BASE_URL },
    timeoutMs: 7000,
    signal,
  })
  if (!res.ok) throw new Error(`ZokoAnime HTTP ${res.status}`)

  const html = await res.text()
  const payloadMatch = html.match(/window\.__P\s*=\s*["']([^"']+)["']/)
  if (!payloadMatch) throw new Error('ZokoAnime player payload not found')

  const playerData = decodeOtakuEmbedPayload(payloadMatch[1])
  if (!playerData?.src) throw new Error('ZokoAnime stream URL missing')

  const subtitleTracks = Array.isArray(playerData.subtitles)
    ? playerData.subtitles
        .filter((t) => Boolean(t?.src))
        .map((t) => ({ lang: t.label || t.lang || 'English', url: t.src! }))
    : []

  return [
    {
      url: playerData.src,
      type: 'hls',
      isM3U8: true,
      headers: { 'User-Agent': DEFAULT_UA, Referer: BASE_URL },
      subtitleTracks,
      intro: playerData.intro ?? null,
      outro: playerData.outro ?? null,
      audioKind: audio,
      provider: name,
      tier,
    },
  ]
}
