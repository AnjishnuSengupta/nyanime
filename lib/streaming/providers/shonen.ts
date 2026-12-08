import { DEFAULT_UA, providerFetch } from './http'
import { findBestMatch, type ProviderContext } from './match'
import type { ProviderStreamSource } from './zokoanime'

export const name = 'shonen'
export const tier = 1

const SITE_BASE = 'https://shonen.to'

function decodeHtml(value: string): string {
  return String(value || '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

async function resolveShonenAnimeId(context: ProviderContext): Promise<string | null> {
  if (Number.isInteger(Number(context.anilistId)) && Number(context.anilistId) > 0) {
    return String(context.anilistId)
  }
  const query = context.titles?.english || context.titles?.romaji
  if (!query) return null

  const html = await providerFetch(`${SITE_BASE}/browse?q=${encodeURIComponent(query)}`, {
    headers: { 'User-Agent': DEFAULT_UA, Accept: 'text/html' },
    timeoutMs: 6000,
    signal: context.signal,
  }).then((r) => (r.ok ? r.text() : ''))

  const cards =
    html.match(/<a\b(?=[^>]*\bclass=["'][^"']*\bcard\b[^"']*["'])[^>]*>[\s\S]*?<\/a>/gi) || []
  const results: Array<{ id: string; title: string }> = []
  for (const card of cards) {
    const href = card.match(/\bhref=["']([^"']+)["']/i)?.[1]
    const title =
      card.match(/\btitle=["']([^"']+)["']/i)?.[1] ||
      card.match(/<div\b[^>]*class=["'][^"']*\bct\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1]
    if (!href || !title) continue
    const id = new URL(href, SITE_BASE).pathname.match(/^\/anime\/(\d+)/)?.[1]
    if (id) results.push({ id, title: decodeHtml(title).trim() })
  }
  const best = findBestMatch(results, context)
  return best.match?.id || null
}

interface ShonenResponse {
  data?: {
    provider?: string
    source?: string
    sources?: Array<{ file?: string; tracks?: Array<{ kind?: string; file?: string; label?: string }> }>
    tracks?: Array<{ kind?: string; file?: string; label?: string }>
  }
}

export async function resolve(context: ProviderContext): Promise<ProviderStreamSource[]> {
  const { episodeNumber = 1, audioKind = 'sub', signal } = context
  if (audioKind === 'dub') throw new Error('Shonen only supports sub')

  const epNum = parseInt(String(episodeNumber), 10)
  if (!Number.isInteger(epNum) || epNum <= 0) throw new Error('Valid episode number required')

  const animeId = await resolveShonenAnimeId(context)
  if (!animeId) throw new Error('Anime ID not found on Shonen')

  const sourceUrl = `${SITE_BASE}/sources/shonen?id=${encodeURIComponent(animeId)}&episode=${epNum}&language=sub`
  const res = await providerFetch(sourceUrl, {
    headers: {
      'User-Agent': DEFAULT_UA,
      Accept: 'application/json',
      Referer: `${SITE_BASE}/watch/${animeId}/${epNum}`,
    },
    timeoutMs: 7000,
    signal,
  })
  if (!res.ok) throw new Error(`Shonen HTTP ${res.status}`)

  const payload = await res.json<ShonenResponse>()
  const data = payload?.data
  if (!data || data.provider !== 'shonen') throw new Error('Unexpected Shonen response')

  const sourceItems = Array.isArray(data.sources) ? data.sources : []
  const rawUrls = [data.source, ...sourceItems.map((i) => i?.file)].filter(
    (u): u is string => typeof u === 'string' && u.length > 0
  )
  if (!rawUrls.length) throw new Error('No playable stream from Shonen')

  const rawTracks = [
    ...(Array.isArray(data.tracks) ? data.tracks : []),
    ...sourceItems.flatMap((i) => (Array.isArray(i?.tracks) ? i.tracks : [])),
  ]
  const subtitleTracks: Array<{ lang: string; url: string }> = []
  const seenTracks = new Set<string>()
  for (const t of rawTracks) {
    if (t?.kind === 'subtitles' && typeof t.file === 'string' && /^https?:\/\//i.test(t.file)) {
      if (!seenTracks.has(t.file)) {
        seenTracks.add(t.file)
        subtitleTracks.push({ lang: t.label || 'English', url: t.file })
      }
    }
  }

  const streamUrl = new URL(rawUrls[0], SITE_BASE).toString()
  const isMp4 = /\.mp4(?:$|[?#])/i.test(streamUrl)

  return [
    {
      url: streamUrl,
      type: isMp4 ? 'mp4' : 'hls',
      isM3U8: !isMp4,
      headers: { 'User-Agent': DEFAULT_UA, Referer: `${SITE_BASE}/` },
      subtitleTracks,
      audioKind: 'sub',
      provider: name,
      tier,
    },
  ]
}
