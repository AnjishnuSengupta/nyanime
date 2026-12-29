'use client'

import {
  fallbackBrowseAnime,
  fallbackGetAiring,
  fallbackGetAnime,
  fallbackGetHome,
  fetchAniZipEpisodeDetails,
  fetchAniZipMappingsOnly,
} from './metadata-fallback'
import {
  jikanGetDetailOptional,
  jikanSearchOptional,
  shikimoriBrowse,
  shikimoriGetAiring,
  shikimoriGetDetail,
  shikimoriGetHome,
  tvMazeGetEpisodes,
} from './metadata-providers-client'
import { fetchPool } from './cloud-pool'
import {
  buildEpisodesFromDetail,
  currentSeason,
  SORTS,
  type BrowseParams,
  type GroupedSearchResponse,
  type HomeData,
} from './catalog-constants'
import type { AiringItem, Episode, Media, MediaDetail } from './types'

const ANILIST_ENDPOINT = 'https://graphql.anilist.co'
const SESSION_PREFIX = 'nyanime.meta.v1:'
const PROVIDER_COOLDOWN_MS = 3 * 60 * 1000

const memCache = new Map<string, { data: unknown; freshUntil: number; staleUntil: number }>()
const inFlight = new Map<string, Promise<unknown>>()
const cooldownUntil = new Map<string, number>()

function isCoolingDown(provider: string): boolean {
  const until = cooldownUntil.get(provider)
  return Boolean(until && Date.now() < until)
}

function markFailed(provider: string): void {
  cooldownUntil.set(provider, Date.now() + PROVIDER_COOLDOWN_MS)
}

function readSessionCache<T>(key: string): { data: T; freshUntil: number; staleUntil: number } | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.sessionStorage.getItem(SESSION_PREFIX + key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { data: T; freshUntil: number; staleUntil: number }
    if (parsed && parsed.staleUntil > Date.now()) return parsed
  } catch {
    // Ignore storage errors
  }
  return null
}

function writeSessionCache(key: string, entry: { data: unknown; freshUntil: number; staleUntil: number }): void {
  if (typeof window === 'undefined') return
  try {
    window.sessionStorage.setItem(SESSION_PREFIX + key, JSON.stringify(entry))
  } catch {
    // Quota full or private mode
  }
}

async function fetchAnilistGql<T>(
  query: string,
  variables: Record<string, unknown> = {},
  freshMs = 5 * 60 * 1000,
): Promise<T> {
  if (isCoolingDown('anilist')) {
    throw new Error('AniList temporarily cooling down')
  }
  const key = `al:${query.slice(0, 120)}:${JSON.stringify(variables)}`
  const now = Date.now()
  const cached = memCache.get(key) ?? readSessionCache<T>(key)
  if (cached && cached.freshUntil > now) {
    memCache.set(key, cached)
    return cached.data as T
  }

  const existing = inFlight.get(key)
  if (existing) return existing as Promise<T>

  const promise = (async () => {
    try {
      const res = await fetch(ANILIST_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(8000),
      })
      const json = (await res.json().catch(() => null)) as {
        data?: T
        errors?: Array<{ message?: string }>
      } | null
      if (!res.ok || !json || json.errors || !json.data) {
        if (res.status === 429 || res.status >= 500 || res.status === 403) markFailed('anilist')
        const msg = json?.errors?.[0]?.message ?? `HTTP ${res.status}`
        throw new Error(`AniList error: ${msg}`)
      }
      const entry = {
        data: json.data,
        freshUntil: Date.now() + freshMs,
        staleUntil: Date.now() + 30 * 60 * 1000,
      }
      memCache.set(key, entry)
      writeSessionCache(key, entry)
      return json.data
    } catch (err) {
      if (!(err instanceof Error && err.message.includes('Not Found'))) {
        markFailed('anilist')
      }
      if (cached && cached.staleUntil > Date.now()) {
        return cached.data as T
      }
      throw err
    } finally {
      inFlight.delete(key)
    }
  })()

  inFlight.set(key, promise)
  return promise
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

type PageOf<T> = { media: T[]; pageInfo?: { total: number; hasNextPage: boolean; currentPage: number } }

async function runWithCache<T>(key: string, freshMs: number, loader: () => Promise<T>): Promise<T> {
  const now = Date.now()
  const hit = memCache.get(key) ?? readSessionCache<T>(key)
  if (hit && hit.freshUntil > now) {
    memCache.set(key, hit)
    return hit.data as T
  }
  const existing = inFlight.get(key)
  if (existing) return existing as Promise<T>

  const p = loader()
    .then((data) => {
      const entry = {
        data,
        freshUntil: Date.now() + freshMs,
        staleUntil: Date.now() + 60 * 60 * 1000,
      }
      memCache.set(key, entry)
      writeSessionCache(key, entry)
      return data
    })
    .finally(() => {
      inFlight.delete(key)
    })

  inFlight.set(key, p)
  return p
}

/**
 * Multi-provider Home loader:
 * AniList -> Kitsu -> Shikimori -> last-resort /api/browse
 */
export async function getHomeClient(): Promise<HomeData> {
  const seasonInfo = currentSeason()
  return runWithCache(`home:${seasonInfo.season}:${seasonInfo.year}`, 10 * 60 * 1000, async () => {
    try {
      const data = await fetchAnilistGql<{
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
        10 * 60 * 1000,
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
      // Fallback 2: Kitsu
    }

    if (!isCoolingDown('kitsu')) {
      try {
        const res = await fallbackGetHome(seasonInfo)
        if (res.trending.length || res.popular.length) return res
      } catch {
        markFailed('kitsu')
      }
    }

    if (!isCoolingDown('shikimori')) {
      try {
        const res = await shikimoriGetHome(seasonInfo)
        if (res.trending.length || res.popular.length) return res
      } catch {
        markFailed('shikimori')
      }
    }

    // Last-resort backend fallback
    type BrowseJson = { media?: Media[]; total?: number }
    const loadBrowseJson = (qs: string) =>
      fetchPool(qs, { kind: 'next-only' }).then((r) =>
        r.ok ? (r.json() as Promise<BrowseJson>) : ({ media: [], total: 0 } as BrowseJson),
      )
    const [trending, popular, season, fresh, top] = await Promise.all([
      loadBrowseJson('/api/browse?sort=trending&page=1'),
      loadBrowseJson('/api/browse?sort=popular&page=1'),
      loadBrowseJson(`/api/browse?season=${seasonInfo.season}&year=${seasonInfo.year}&sort=popular&page=1`),
      loadBrowseJson('/api/browse?sort=newest&status=RELEASING&page=1'),
      loadBrowseJson('/api/browse?sort=score&page=1'),
    ])
    return {
      trending: trending.media ?? [],
      popular: popular.media ?? [],
      season: season.media ?? [],
      seasonTotal: season.total ?? 0,
      fresh: fresh.media ?? [],
      top: top.media ?? [],
      seasonInfo,
    }
  })
}

/**
 * Multi-provider Airing Schedule loader:
 * AniList -> Kitsu -> Shikimori calendar
 */
export async function getAiringClient(days = 7): Promise<AiringItem[]> {
  return runWithCache(`airing:${days}`, 15 * 60 * 1000, async () => {
    try {
      const hour = Math.floor(Date.now() / 3_600_000) * 3600
      const from = hour - 36 * 3600
      const to = hour + days * 86400 + 12 * 3600
      const pages = await Promise.all(
        [1, 2, 3, 4].map((page) =>
          fetchAnilistGql<{ Page: { airingSchedules: AiringItem[] } }>(
            `query Airing($page: Int, $from: Int, $to: Int) {
              Page(page: $page, perPage: 50) {
                airingSchedules(airingAt_greater: $from, airingAt_lesser: $to, sort: TIME) {
                  id episode airingAt
                  media { id isAdult popularity format title { romaji english native } coverImage { large color } }
                }
              }
            }`,
            { page, from, to },
            15 * 60 * 1000,
          ).catch(() => ({ Page: { airingSchedules: [] as AiringItem[] } })),
        ),
      )
      const seen = new Set<number>()
      const items = pages
        .flatMap((p) => p.Page.airingSchedules)
        .filter((a) => !a.media.isAdult && a.media.popularity > 1500 && !seen.has(a.id) && seen.add(a.id))
      if (items.length > 0) return items
    } catch {
      // Fallback
    }

    if (!isCoolingDown('kitsu')) {
      try {
        const items = await fallbackGetAiring()
        if (items.length > 0) return items
      } catch {
        markFailed('kitsu')
      }
    }

    if (!isCoolingDown('shikimori')) {
      try {
        const items = await shikimoriGetAiring()
        if (items.length > 0) return items
      } catch {
        markFailed('shikimori')
      }
    }

    return []
  })
}

/**
 * Multi-provider Browse loader:
 * AniList -> Kitsu -> Shikimori -> optional Jikan -> last-resort /api/browse
 */
export async function browseAnimeClient(params: BrowseParams): Promise<{
  media: Media[]
  total: number
  hasNextPage: boolean
}> {
  const sortKey = params.sort && SORTS[params.sort] ? params.sort : params.q ? 'relevance' : 'trending'
  const sort = sortKey === 'relevance' ? ['SEARCH_MATCH'] : [SORTS[sortKey].value]
  const cacheKey = `browse:${JSON.stringify({ ...params, sortKey })}`

  return runWithCache(cacheKey, 5 * 60 * 1000, async () => {
    try {
      const data = await fetchAnilistGql<{ Page: PageOf<Media> }>(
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
      )
      return {
        media: data.Page.media,
        total: data.Page.pageInfo?.total ?? data.Page.media.length,
        hasNextPage: data.Page.pageInfo?.hasNextPage ?? false,
      }
    } catch {
      // Fallback
    }

    if (!isCoolingDown('kitsu')) {
      try {
        const res = await fallbackBrowseAnime(params)
        if (res.media.length > 0 || !params.q) return res
      } catch {
        markFailed('kitsu')
      }
    }

    if (!isCoolingDown('shikimori')) {
      try {
        const res = await shikimoriBrowse(params)
        if (res.media.length > 0) return res
      } catch {
        markFailed('shikimori')
      }
    }

    if (params.q && !isCoolingDown('jikan')) {
      try {
        const media = await jikanSearchOptional(params.q)
        if (media.length > 0) return { media, total: media.length, hasNextPage: false }
      } catch {
        markFailed('jikan')
      }
    }

    // Last-resort backend fallback
    const qs = new URLSearchParams()
    if (params.q) qs.set('q', params.q)
    if (params.genres?.length) qs.set('genre', params.genres.join(','))
    if (params.year) qs.set('year', String(params.year))
    if (params.season) qs.set('season', params.season)
    if (params.format) qs.set('format', params.format)
    if (params.status) qs.set('status', params.status)
    if (params.scoreMin) qs.set('score', String(params.scoreMin))
    if (params.sort) qs.set('sort', params.sort)
    qs.set('page', String(params.page ?? 1))
    const res = await fetchPool(`/api/browse?${qs.toString()}`, { kind: 'next-only' })
    if (!res.ok) throw new Error(`Browse HTTP ${res.status}`)
    const data = (await res.json()) as { media?: Media[]; total?: number; hasNextPage?: boolean }
    return {
      media: data.media ?? [],
      total: data.total ?? 0,
      hasNextPage: Boolean(data.hasNextPage),
    }
  })
}

async function enrichDetailEpisodes(media: MediaDetail): Promise<MediaDetail> {
  const hasCount = Boolean(media.episodes && media.episodes > 0)
  const hasDetails = Boolean(media.episodeDetails && Object.keys(media.episodeDetails).length > 0)
  if (hasCount && hasDetails) return media

  // Supplement missing episode count / titles from Shikimori, TVMaze, or backend episodes endpoint
  if (!hasCount && media.idMal && !isCoolingDown('shikimori')) {
    try {
      const shiki = await shikimoriGetDetail(media.idMal, media.id)
      if (shiki?.episodes && shiki.episodes > 0) {
        media.episodes = shiki.episodes
      }
    } catch {
      markFailed('shikimori')
    }
  }

  const title = media.title.english || media.title.romaji || ''
  if ((!media.episodeDetails || Object.keys(media.episodeDetails).length === 0) && title && !isCoolingDown('tvmaze')) {
    try {
      const tvEps = await tvMazeGetEpisodes(title)
      if (tvEps.length > 0) {
        const nextDetails: NonNullable<MediaDetail['episodeDetails']> = {}
        for (const e of tvEps) {
          nextDetails[e.number] = {
            title: e.title,
            brief: e.brief ?? null,
            thumbnail: e.thumbnail,
            airedAt: e.airedAt,
          }
        }
        media.episodeDetails = nextDetails
        if (!media.episodes && media.status !== 'NOT_YET_RELEASED') {
          media.episodes = tvEps.length
        }
      }
    } catch {
      markFailed('tvmaze')
    }
  }

  if (
    (!media.episodes || media.episodes <= 0) &&
    !media.nextAiringEpisode &&
    !media.airingSchedule.nodes.length &&
    !media.streamingEpisodes.length &&
    media.status !== 'NOT_YET_RELEASED'
  ) {
    try {
      const res = await fetchPool(`/api/anime/${media.id}/episodes`, { kind: 'playback' })
      if (res.ok) {
        const data = (await res.json()) as { episodes?: unknown[] }
        if (Array.isArray(data.episodes) && data.episodes.length > 0) {
          media.episodes = data.episodes.length
        }
      }
    } catch {
      // Non-fatal
    }
  }

  return media
}

/**
 * Multi-provider Anime Detail loader:
 * AniList (+ Ani.zip) -> Kitsu -> Shikimori (via Ani.zip malId) -> optional Jikan
 */
export async function getAnimeClient(id: number): Promise<MediaDetail | null> {
  if (!Number.isInteger(id) || id <= 0) return null
  return runWithCache(`anime:${id}`, 10 * 60 * 1000, async () => {
    try {
      const [data, aniZipExtra] = await Promise.all([
        fetchAnilistGql<{ Media: MediaDetail | null }>(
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
          15 * 60 * 1000,
        ),
        fetchAniZipEpisodeDetails(id).catch(() => null),
      ])
      if (data.Media) {
        const media: MediaDetail = {
          ...data.Media,
          episodeDetails: aniZipExtra?.episodeDetails,
        }
        if (!media.episodes && aniZipExtra?.aniZip?.episodeCount) {
          media.episodes = aniZipExtra.aniZip.episodeCount
        }
        return enrichDetailEpisodes(media)
      }
    } catch {
      // Fall through to secondary providers
    }

    // Fallback 2: Kitsu (+ Ani.zip inside fallbackGetAnime)
    if (!isCoolingDown('kitsu')) {
      try {
        const kitsu = await fallbackGetAnime(id)
        if (kitsu) return enrichDetailEpisodes(kitsu)
      } catch {
        markFailed('kitsu')
      }
    }

    // Resolve MAL ID via Ani.zip for Shikimori / Jikan fallbacks
    const mapping = await fetchAniZipMappingsOnly(id).catch(() => null)
    const malId = mapping?.malId ?? null

    if (malId && !isCoolingDown('shikimori')) {
      try {
        const shiki = await shikimoriGetDetail(malId, id)
        if (shiki) return enrichDetailEpisodes(shiki)
      } catch {
        markFailed('shikimori')
      }
    }

    if (malId && !isCoolingDown('jikan')) {
      try {
        const jikan = await jikanGetDetailOptional(malId, id)
        if (jikan) return enrichDetailEpisodes(jikan)
      } catch {
        markFailed('jikan')
      }
    }

    return null
  })
}

export function buildEpisodesClient(media: MediaDetail): Episode[] {
  return buildEpisodesFromDetail(media)
}

/**
 * Multi-provider Command Palette search:
 * AniList -> Kitsu -> Shikimori -> last-resort /api/search
 */
export async function quickSearchClient(q: string): Promise<GroupedSearchResponse> {
  const clean = q.trim()
  if (clean.length < 2) return { media: [], characters: [], studios: [] }

  return runWithCache(`qsearch:${clean.toLowerCase()}`, 10 * 60 * 1000, async () => {
    try {
      const data = await fetchAnilistGql<{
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
        { search: clean },
        10 * 60 * 1000,
      )
      return {
        media: data.anime.media,
        characters: data.characters.characters,
        studios: data.studios.studios,
      }
    } catch {
      // Fall through
    }

    if (!isCoolingDown('kitsu')) {
      try {
        const res = await fallbackBrowseAnime({ q: clean, page: 1 })
        if (res.media.length > 0) {
          return { media: res.media.slice(0, 6), characters: [], studios: [] }
        }
      } catch {
        markFailed('kitsu')
      }
    }

    if (!isCoolingDown('shikimori')) {
      try {
        const res = await shikimoriBrowse({ q: clean, page: 1 })
        if (res.media.length > 0) {
          return { media: res.media.slice(0, 6), characters: [], studios: [] }
        }
      } catch {
        markFailed('shikimori')
      }
    }

    return { media: [], characters: [], studios: [] }
  })
}
