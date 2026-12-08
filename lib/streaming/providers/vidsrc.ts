import { DEFAULT_UA, providerFetch } from './http'
import { findBestMatch, type ProviderContext } from './match'
import type { ProviderStreamSource } from './zokoanime'

export const name = 'vidsrc'
export const tier = 2

const CINEMETA_SERIES_BASE = 'https://v3-cinemeta.strem.io/catalog/series/top/search='
const CINEMETA_MOVIE_BASE = 'https://v3-cinemeta.strem.io/catalog/movie/top/search='
const VIDSRC_EMBED_TV = 'https://vidsrc.to/embed/tv'
const VIDSRC_EMBED_MOVIE = 'https://vidsrc.to/embed/movie'

interface CinemetaMeta {
  imdb_id?: string
  id?: string
  name?: string
  releaseInfo?: string
  type?: string
}

async function searchImdbId(title: string, signal?: AbortSignal): Promise<CinemetaMeta[]> {
  const encoded = encodeURIComponent(title)
  const urls = [`${CINEMETA_SERIES_BASE}${encoded}.json`, `${CINEMETA_MOVIE_BASE}${encoded}.json`]

  const results = await Promise.allSettled(
    urls.map(async (url) => {
      const res = await providerFetch(url, {
        headers: { 'User-Agent': DEFAULT_UA, Accept: 'application/json' },
        timeoutMs: 6000,
        signal,
      })
      if (!res.ok) return []
      const data = await res.json<{ metas?: CinemetaMeta[] }>().catch(() => ({ metas: [] }))
      return Array.isArray(data?.metas) ? data.metas : []
    })
  )

  const seen = new Set<string>()
  const metas: CinemetaMeta[] = []
  for (const r of results) {
    if (r.status !== 'fulfilled') continue
    for (const m of r.value) {
      const id = m.imdb_id || m.id
      if (id && !seen.has(id)) {
        seen.add(id)
        metas.push(m)
      }
    }
  }
  return metas
}

export async function resolve(context: ProviderContext): Promise<ProviderStreamSource[]> {
  const { titles = {}, episodeNumber = 1, season = 1, audioKind = 'sub', signal } = context
  const title = titles.english || titles.romaji || titles.native
  if (!title) throw new Error('Title required for VidSrc')

  const searchResults = await searchImdbId(title, signal)
  if (!searchResults.length) throw new Error('No Cinemeta/IMDb match')

  const best = findBestMatch(searchResults, context, {
    extractors: {
      getTitle: (m) => m.name || '',
      getYear: (m) => parseInt(m.releaseInfo || '', 10) || null,
    },
  })
  if (!best.match) throw new Error(best.reason || 'No confident match on VidSrc')

  const match = best.match
  const imdbId = match.imdb_id || match.id
  const isMovie = match.type === 'movie' || context.format === 'MOVIE' || Boolean(context.isMovie)

  const embedUrl = isMovie
    ? `${VIDSRC_EMBED_MOVIE}/${imdbId}`
    : `${VIDSRC_EMBED_TV}/${imdbId}/${season || 1}/${episodeNumber}`

  return [
    {
      url: embedUrl,
      embedUrl,
      type: 'embed',
      isM3U8: false,
      headers: { Referer: 'https://vidsrc.to/' },
      subtitleTracks: [],
      audioKind,
      provider: name,
      tier,
    },
  ]
}
