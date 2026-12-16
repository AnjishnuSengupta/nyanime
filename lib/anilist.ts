import 'server-only'
import {
  fallbackBrowseAnime,
  fallbackGetAiring,
  fallbackGetAnime,
  fallbackGetHome,
  fallbackGetRandomStack,
  fetchAniZipEpisodeDetails,
} from './metadata-fallback'
import { IS_WORKERD } from './streaming/net'
import { getEpisodesForAnime } from './streaming/airing'
import { providerFetch } from './streaming/providers/http'
import type { AiringItem, Episode, Media, MediaDetail } from './types'

const ENDPOINT = 'https://graphql.anilist.co'

interface SwrEntry {
  data: unknown
  freshUntil: number
  staleUntil: number
}

const g = globalThis as {
  __nyanimeGqlSwr?: Map<string, SwrEntry>
  __nyanimeGqlInFlight?: Map<string, Promise<unknown>>
  __nyanimeAnilistBlockedUntil?: number
}
const memCache = g.__nyanimeGqlSwr ?? new Map<string, SwrEntry>()
const inFlight = g.__nyanimeGqlInFlight ?? new Map<string, Promise<unknown>>()
g.__nyanimeGqlSwr = memCache
g.__nyanimeGqlInFlight = inFlight

async function fetchGqlFresh<T>(query: string, variables: Record<string, unknown>, freshMs: number, key: string): Promise<T> {
  if (IS_WORKERD && g.__nyanimeAnilistBlockedUntil && g.__nyanimeAnilistBlockedUntil > Date.now()) {
    throw new Error('AniList request failed: edge WAF blocked')
  }
  const existing = inFlight.get(key)
  if (existing) return existing as Promise<T>

  const promise = (async () => {
    let lastErr: unknown
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await providerFetch(ENDPOINT, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': 'NyAnime/4.0 (+https://www.nyanime.qd.je)',
          },
          body: JSON.stringify({ query, variables }),
          timeoutMs: 8000,
        })
        const json = (await res.json().catch(() => null)) as { data?: T; errors?: Array<{ message?: string }> } | null
        if (!res.ok || !json || json.errors) {
          if (res.status === 403 && IS_WORKERD) {
            g.__nyanimeAnilistBlockedUntil = Date.now() + 10 * 60 * 1000
          }
          const message = json?.errors?.[0]?.message ?? `HTTP ${res.status}`
          throw new Error(`AniList request failed: ${message}`)
        }
        const now = Date.now()
        memCache.set(key, {
          data: json.data,
          freshUntil: now + freshMs,
          staleUntil: now + 6 * 60 * 60 * 1000,
        })
        if (memCache.size > 250) {
          const oldest = memCache.keys().next().value
          if (oldest !== undefined) memCache.delete(oldest)
        }
        return json.data as T
      } catch (err) {
        lastErr = err
        if (err instanceof Error && err.message.startsWith('AniList request failed:')) throw err
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('AniList request failed')
  })().finally(() => {
    inFlight.delete(key)
  })

  inFlight.set(key, promise)
  return promise
}

async function gql<T>(query: string, variables: Record<string, unknown> = {}, revalidate = 900): Promise<T> {
  const key = `${query}:${JSON.stringify(variables)}`
  const now = Date.now()
  const freshMs = Math.min(revalidate, 600) * 1000
  const cached = memCache.get(key)

  if (cached) {
    if (cached.freshUntil > now) {
      return cached.data as T
    }
    if (cached.staleUntil > now) {
      void fetchGqlFresh<T>(query, variables, freshMs, key).catch(() => {})
      return cached.data as T
    }
  }

  return fetchGqlFresh<T>(query, variables, freshMs, key)
}

const CARD = /* GraphQL */ `
  fragment card on Media {
    id
    idMal
    title { romaji english native }
    coverImage { extraLarge large color }
    bannerImage
    description(asHtml: false)
    genres
    averageScore
    episodes
    duration
    status
    season
    seasonYear
    format
    studios(isMain: true) { nodes { name } }
    nextAiringEpisode { episode airingAt }
    trailer { id site }
  }
`

export const GENRES = [
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Fantasy',
  'Horror',
  'Mahou Shoujo',
  'Mecha',
  'Music',
  'Mystery',
  'Psychological',
  'Romance',
  'Sci-Fi',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Thriller',
]

export function currentSeason(date = new Date()) {
  const m = date.getUTCMonth()
  const season = m < 3 ? 'WINTER' : m < 6 ? 'SPRING' : m < 9 ? 'SUMMER' : 'FALL'
  return { season, year: date.getUTCFullYear() }
}

type PageOf<T> = { media: T[]; pageInfo?: { total: number; hasNextPage: boolean; currentPage: number } }

export type HomeData = {
  trending: Media[]
  popular: Media[]
  season: Media[]
  seasonTotal: number
  fresh: Media[]
  top: Media[]
  seasonInfo: { season: string; year: number }
}

export async function getHome(): Promise<HomeData> {
  const seasonInfo = currentSeason()
  try {
    const data = await gql<{
      trending: PageOf<Media>
      popular: PageOf<Media>
      season: PageOf<Media>
      fresh: PageOf<Media>
      top: PageOf<Media>
    }>(
      `${CARD}
      query Home($season: MediaSeason, $year: Int) {
        trending: Page(perPage: 18) { media(type: ANIME, sort: TRENDING_DESC, isAdult: false) { ...card } }
        popular: Page(perPage: 18) { media(type: ANIME, sort: POPULARITY_DESC, isAdult: false) { ...card } }
        season: Page(perPage: 18) {
          pageInfo { total hasNextPage currentPage }
          media(type: ANIME, season: $season, seasonYear: $year, sort: POPULARITY_DESC, isAdult: false) { ...card }
        }
        fresh: Page(perPage: 18) {
          media(type: ANIME, status: RELEASING, sort: START_DATE_DESC, popularity_greater: 3000, isAdult: false) { ...card }
        }
        top: Page(perPage: 18) { media(type: ANIME, sort: SCORE_DESC, isAdult: false) { ...card } }
      }`,
      seasonInfo,
    )
    return {
      trending: data.trending.media,
      popular: data.popular.media,
      season: data.season.media,
      seasonTotal: data.season.pageInfo?.total ?? data.season.media.length,
      fresh: data.fresh.media,
      top: data.top.media,
      seasonInfo,
    }
  } catch {
    return fallbackGetHome(seasonInfo)
  }
}

export async function getAiring(days = 7): Promise<AiringItem[]> {
  const hour = Math.floor(Date.now() / 3_600_000) * 3600
  const from = hour - 36 * 3600
  const to = hour + days * 86400 + 12 * 3600
  const pages = await Promise.all(
    [1, 2, 3, 4].map((page) =>
      gql<{ Page: { airingSchedules: AiringItem[] } }>(
        `query Airing($page: Int, $from: Int, $to: Int) {
          Page(page: $page, perPage: 50) {
            airingSchedules(airingAt_greater: $from, airingAt_lesser: $to, sort: TIME) {
              id episode airingAt
              media { id isAdult popularity format title { romaji english native } coverImage { large color } }
            }
          }
        }`,
        { page, from, to },
        1800,
      ).catch(() => ({ Page: { airingSchedules: [] as AiringItem[] } })),
    ),
  )
  const seen = new Set<number>()
  const items = pages
    .flatMap((p) => p.Page.airingSchedules)
    .filter((a) => !a.media.isAdult && a.media.popularity > 1500 && !seen.has(a.id) && seen.add(a.id))
  if (items.length > 0) return items
  return fallbackGetAiring()
}

async function enrichEpisodeCount(media: MediaDetail | null): Promise<MediaDetail | null> {
  if (!media) return null
  if (
    (!media.episodes || media.episodes <= 0) &&
    !media.nextAiringEpisode &&
    !media.airingSchedule.nodes.length &&
    !media.streamingEpisodes.length &&
    (!media.episodeDetails || !Object.keys(media.episodeDetails).length) &&
    media.status !== 'NOT_YET_RELEASED'
  ) {
    const extra = await getEpisodesForAnime(String(media.id), 'sub').catch(() => null)
    if (extra?.episodes?.length) {
      media.episodes = extra.episodes.length
    }
  }
  return media
}

export async function getAnime(id: number): Promise<MediaDetail | null> {
  try {
    const [data, aniZipExtra] = await Promise.all([
      gql<{ Media: MediaDetail | null }>(
        `${CARD}
        query Detail($id: Int) {
          Media(id: $id, type: ANIME) {
            ...card
            source
            streamingEpisodes { title thumbnail }
            characters(sort: [ROLE, RELEVANCE], perPage: 16) {
              edges {
                role
                node { id name { full native } image { large } }
                voiceActors(language: JAPANESE) { id name { full native } image { medium } }
              }
            }
            relations {
              edges {
                relationType
                node { id type format status seasonYear title { romaji english native } coverImage { large color } }
              }
            }
            recommendations(perPage: 12, sort: RATING_DESC) { nodes { mediaRecommendation { ...card } } }
            airingSchedule(perPage: 50) { nodes { episode airingAt } }
          }
        }`,
        { id },
        1800,
      ),
      fetchAniZipEpisodeDetails(id).catch(() => null),
    ])
    if (!data.Media) return null
    const media: MediaDetail = {
      ...data.Media,
      episodeDetails: aniZipExtra?.episodeDetails,
    }
    if (!media.episodes && aniZipExtra?.aniZip?.episodeCount) {
      media.episodes = aniZipExtra.aniZip.episodeCount
    }
    return enrichEpisodeCount(media)
  } catch (err) {
    if (err instanceof Error && err.message.includes('Not Found')) return null
    try {
      const lite = await gql<{ Media: Media | null }>(
        `${CARD}
        query DetailLite($id: Int) {
          Media(id: $id, type: ANIME) { ...card }
        }`,
        { id },
        1800,
      )
      if (lite.Media) {
        const aniZipExtra = await fetchAniZipEpisodeDetails(id).catch(() => null)
        return enrichEpisodeCount({
          ...lite.Media,
          episodes: lite.Media.episodes ?? aniZipExtra?.aniZip?.episodeCount ?? null,
          source: null,
          streamingEpisodes: [],
          episodeDetails: aniZipExtra?.episodeDetails,
          characters: { edges: [] },
          relations: { edges: [] },
          recommendations: { nodes: [] },
          airingSchedule: { nodes: [] },
        })
      }
    } catch {
      // Fall through to Kitsu/AniZip/Jikan fallback
    }
    return enrichEpisodeCount(await fallbackGetAnime(id))
  }
}

export function buildEpisodes(m: MediaDetail): Episode[] {
  const nowSec = Math.floor(Date.now() / 1000)
  const airedCount = m.nextAiringEpisode ? m.nextAiringEpisode.episode - 1 : null
  const maxAniZipEp = m.episodeDetails
    ? Object.keys(m.episodeDetails)
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0)
        .reduce((mx, n) => Math.max(mx, n), 0)
    : 0
  const maxSchedEp = m.airingSchedule.nodes.reduce((mx, n) => Math.max(mx, n.episode || 0), 0)

  const titles = new Map<number, { title: string | null; thumbnail: string | null }>()
  let maxStreamEp = m.streamingEpisodes.length
  for (const ep of m.streamingEpisodes) {
    const match = ep.title?.match(/^Episode\s+(\d+)\s*[-:]\s*(.+)$/i)
    if (match) {
      const num = Number(match[1])
      if (num > maxStreamEp) maxStreamEp = num
      if (!titles.has(num)) {
        titles.set(num, { title: match[2].trim(), thumbnail: ep.thumbnail })
      }
    }
  }
  const total =
    (m.episodes && m.episodes > 0 ? m.episodes : null) ??
    Math.max(m.nextAiringEpisode?.episode ?? 0, maxSchedEp, maxAniZipEp, maxStreamEp)
  const airTimes = new Map(m.airingSchedule.nodes.map((n) => [n.episode, n.airingAt]))

  return Array.from({ length: total }, (_, i) => {
    const number = i + 1
    const az = m.episodeDetails?.[number]
    const st = titles.get(number)
    const airedAt = az?.airedAt ?? airTimes.get(number) ?? null
    const aired =
      m.status === 'FINISHED' ||
      (airedCount !== null ? number <= airedCount : airedAt ? airedAt < nowSec : m.status !== 'NOT_YET_RELEASED')
    return {
      number,
      title: az?.title ?? st?.title ?? null,
      brief: az?.brief ?? null,
      thumbnail: az?.thumbnail ?? st?.thumbnail ?? null,
      airedAt,
      aired,
    }
  })
}

export type BrowseParams = {
  q?: string
  genres?: string[]
  year?: number
  season?: string
  format?: string
  status?: string
  scoreMin?: number
  sort?: string
  page?: number
}

export const SORTS: Record<string, { label: string; value: string }> = {
  trending: { label: 'Trending', value: 'TRENDING_DESC' },
  popular: { label: 'Popular', value: 'POPULARITY_DESC' },
  score: { label: 'Top rated', value: 'SCORE_DESC' },
  newest: { label: 'Newest', value: 'START_DATE_DESC' },
  title: { label: 'A to Z', value: 'TITLE_ROMAJI' },
}

export async function browseAnime(params: BrowseParams) {
  const sortKey = params.sort && SORTS[params.sort] ? params.sort : params.q ? 'relevance' : 'trending'
  const sort = sortKey === 'relevance' ? ['SEARCH_MATCH'] : [SORTS[sortKey].value]
  try {
    const data = await gql<{ Page: PageOf<Media> }>(
      `${CARD}
      query Browse($page: Int, $search: String, $genres: [String], $year: Int, $season: MediaSeason, $format: MediaFormat, $status: MediaStatus, $scoreMin: Int, $sort: [MediaSort]) {
        Page(page: $page, perPage: 30) {
          pageInfo { total hasNextPage currentPage }
          media(type: ANIME, isAdult: false, search: $search, genre_in: $genres, seasonYear: $year, season: $season, format: $format, status: $status, averageScore_greater: $scoreMin, sort: $sort) { ...card }
        }
      }`,
      {
        page: params.page ?? 1,
        search: params.q || undefined,
        genres: params.genres?.length ? params.genres : undefined,
        year: params.year || undefined,
        season: params.season || undefined,
        format: params.format || undefined,
        status: params.status || undefined,
        scoreMin: params.scoreMin ? params.scoreMin * 10 - 1 : undefined,
        sort,
      },
      600,
    )
    return {
      media: data.Page.media,
      total: data.Page.pageInfo?.total ?? data.Page.media.length,
      hasNextPage: data.Page.pageInfo?.hasNextPage ?? false,
    }
  } catch {
    return fallbackBrowseAnime(params)
  }
}

export type GroupedSearchResponse = {
  media: Media[]
  characters: {
    id: number
    name: { full: string | null; native: string | null }
    image: { medium: string | null }
    media: { nodes: { id: number; title: { english: string | null; romaji: string | null; native: string | null } }[] }
  }[]
  studios: {
    id: number
    name: string
    media: {
      nodes: {
        id: number
        title: { english: string | null; romaji: string | null; native: string | null }
        coverImage: { medium: string | null; color: string | null }
      }[]
    }
  }[]
}

export async function quickSearch(q: string): Promise<GroupedSearchResponse> {
  try {
    const data = await gql<{
      anime: { media: Media[] }
      characters: { characters: GroupedSearchResponse['characters'] }
      studios: { studios: GroupedSearchResponse['studios'] }
    }>(
      `${CARD}
      query Quick($search: String) {
        anime: Page(perPage: 6) {
          media(type: ANIME, isAdult: false, search: $search, sort: [SEARCH_MATCH, POPULARITY_DESC]) { ...card }
        }
        characters: Page(perPage: 4) {
          characters(search: $search, sort: [SEARCH_MATCH, FAVOURITES_DESC]) {
            id
            name { full native }
            image { medium }
            media(perPage: 1, type: ANIME, sort: POPULARITY_DESC) {
              nodes { id title { english romaji native } }
            }
          }
        }
        studios: Page(perPage: 4) {
          studios(search: $search, sort: SEARCH_MATCH) {
            id
            name
            media(perPage: 1, sort: POPULARITY_DESC, isMain: true) {
              nodes { id title { english romaji native } coverImage { medium color } }
            }
          }
        }
      }`,
      { search: q },
      3600,
    )
    return {
      media: data.anime.media,
      characters: data.characters.characters,
      studios: data.studios.studios,
    }
  } catch {
    const res = await fallbackBrowseAnime({ q, page: 1 }).catch(() => ({ media: [] as Media[] }))
    return {
      media: res.media.slice(0, 6),
      characters: [],
      studios: [],
    }
  }
}

export async function getRandomStack(count = 5) {
  try {
    const page = 1 + Math.floor(Math.random() * 15)
    const data = await gql<{ Page: { media: Media[] } }>(
      `${CARD}
      query Random($page: Int) { Page(page: $page, perPage: 25) { media(type: ANIME, isAdult: false, sort: POPULARITY_DESC) { ...card } } }`,
      { page },
      3600,
    )
    const list = [...data.Page.media].filter((m) => m.coverImage.extraLarge || m.coverImage.large)
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[list[i], list[j]] = [list[j], list[i]]
    }
    return list.slice(0, count)
  } catch {
    return fallbackGetRandomStack(count)
  }
}

export async function getRandomId() {
  const stack = await getRandomStack(1)
  return stack[0]?.id ?? 1
}
