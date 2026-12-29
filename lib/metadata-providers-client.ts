import type { AiringItem, Episode, Media, MediaDetail } from './types'
import { currentSeason, type BrowseParams, type HomeData } from './catalog-constants'

const SHIKIMORI_BASE = 'https://shikimori.io'
const TVMAZE_BASE = 'https://api.tvmaze.com'
const JIKAN_BASE = 'https://api.jikan.moe/v4'

interface ShikimoriAnime {
  id: number
  name?: string
  russian?: string | null
  english?: Array<string | null> | string | null
  japanese?: Array<string | null> | string | null
  image?: { original?: string; preview?: string } | null
  kind?: string | null
  score?: string | number | null
  status?: string | null
  episodes?: number | null
  episodes_aired?: number | null
  duration?: number | null
  aired_on?: string | null
  description?: string | null
  genres?: Array<{ name?: string }> | null
  studios?: Array<{ name?: string }> | null
  next_episode_at?: string | null
}

function absoluteShikiImage(path?: string | null): string | null {
  if (!path) return null
  if (/^https?:\/\//i.test(path)) return path
  if (path.startsWith('/')) return `${SHIKIMORI_BASE}${path}`
  return `${SHIKIMORI_BASE}/${path}`
}

function mapShikiStatus(status?: string | null): string | null {
  switch (String(status || '').toLowerCase()) {
    case 'released':
      return 'FINISHED'
    case 'ongoing':
      return 'RELEASING'
    case 'anons':
      return 'NOT_YET_RELEASED'
    default:
      return null
  }
}

function mapShikiFormat(kind?: string | null): string | null {
  const k = String(kind || '').toLowerCase()
  if (k === 'tv') return 'TV'
  if (k === 'movie') return 'MOVIE'
  if (k === 'ova') return 'OVA'
  if (k === 'ona') return 'ONA'
  if (k === 'special') return 'SPECIAL'
  if (k === 'music') return 'MUSIC'
  return k ? k.toUpperCase() : null
}

function monthToSeason(month: number): string {
  if (month <= 3) return 'WINTER'
  if (month <= 6) return 'SPRING'
  if (month <= 9) return 'SUMMER'
  return 'FALL'
}

function firstString(val: unknown): string | null {
  if (typeof val === 'string' && val.trim()) return val.trim()
  if (Array.isArray(val)) {
    for (const v of val) {
      if (typeof v === 'string' && v.trim()) return v.trim()
    }
  }
  return null
}

function stripBbcode(input?: string | null): string | null {
  if (!input) return null
  const cleaned = input.replace(/\[[^\]]*\]/g, '').trim()
  return cleaned || null
}

function mapShikimoriToMedia(item: ShikimoriAnime, overrideAnilistId?: number): Media | null {
  if (!item?.id) return null
  const scoreNum = Number(item.score)
  const dateMatch = String(item.aired_on || '').match(/^(\d{4})-(\d{2})/)
  const seasonYear = dateMatch ? Number(dateMatch[1]) : null
  const season = dateMatch ? monthToSeason(Number(dateMatch[2])) : null
  const img = absoluteShikiImage(item.image?.original ?? item.image?.preview)
  const totalEps =
    item.episodes && item.episodes > 0
      ? item.episodes
      : item.episodes_aired && item.episodes_aired > 0
        ? item.episodes_aired
        : null
  const nextEpAt = item.next_episode_at ? Math.floor(Date.parse(item.next_episode_at) / 1000) : 0
  const nextEpNum = item.episodes_aired && item.episodes_aired > 0 ? item.episodes_aired + 1 : 0

  return {
    id: overrideAnilistId || item.id,
    idMal: item.id,
    title: {
      english: firstString(item.english) ?? item.name ?? null,
      romaji: item.name ?? null,
      native: firstString(item.japanese),
    },
    coverImage: {
      extraLarge: img,
      large: img,
      color: null,
    },
    bannerImage: null,
    description: stripBbcode(item.description),
    genres: (item.genres || []).map((g) => g.name || '').filter(Boolean).slice(0, 5),
    averageScore: Number.isFinite(scoreNum) && scoreNum > 0 ? Math.round(scoreNum * 10) : null,
    episodes: totalEps,
    duration: item.duration && item.duration > 0 ? item.duration : null,
    status: mapShikiStatus(item.status),
    season,
    seasonYear,
    format: mapShikiFormat(item.kind),
    studios: {
      nodes: (item.studios || []).map((s) => ({ name: s.name || '' })).filter((s) => Boolean(s.name)),
    },
    nextAiringEpisode:
      nextEpAt > 0 && nextEpNum > 0 ? { episode: nextEpNum, airingAt: nextEpAt } : null,
  }
}

async function fetchJson<T>(url: string, timeoutMs = 6000): Promise<T> {
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as T
}

export async function shikimoriBrowse(params: BrowseParams): Promise<{
  media: Media[]
  total: number
  hasNextPage: boolean
}> {
  const page = Math.max(1, params.page ?? 1)
  const limit = 20
  const qs = new URLSearchParams({
    page: String(page),
    limit: String(limit),
    censored: 'true',
  })

  if (params.q) qs.set('search', params.q)
  if (params.year) {
    const s = params.season ? params.season.toLowerCase() : ''
    qs.set('season', s ? `${s}_${params.year}` : String(params.year))
  }
  if (params.format) qs.set('kind', params.format.toLowerCase())
  if (params.status === 'FINISHED') qs.set('status', 'released')
  else if (params.status === 'RELEASING') qs.set('status', 'ongoing')
  else if (params.status === 'NOT_YET_RELEASED') qs.set('status', 'anons')
  if (params.scoreMin) qs.set('score', String(params.scoreMin))

  switch (params.sort) {
    case 'score':
      qs.set('order', 'ranked')
      break
    case 'newest':
      qs.set('order', 'aired_on')
      break
    case 'title':
      qs.set('order', 'name')
      break
    case 'popular':
    case 'trending':
    default:
      qs.set('order', 'popularity')
      break
  }

  const list = await fetchJson<ShikimoriAnime[]>(`${SHIKIMORI_BASE}/api/animes?${qs.toString()}`)
  const media = (Array.isArray(list) ? list : [])
    .map((item) => mapShikimoriToMedia(item))
    .filter((m): m is Media => Boolean(m))
  return {
    media,
    total: media.length >= limit ? page * limit + limit : (page - 1) * limit + media.length,
    hasNextPage: media.length >= limit,
  }
}

export async function shikimoriGetHome(seasonInfo = currentSeason()): Promise<HomeData> {
  const [popular, fresh, top, season] = await Promise.all([
    shikimoriBrowse({ sort: 'popular', page: 1 }),
    shikimoriBrowse({ sort: 'newest', status: 'RELEASING', page: 1 }),
    shikimoriBrowse({ sort: 'score', page: 1 }),
    shikimoriBrowse({
      season: seasonInfo.season,
      year: seasonInfo.year,
      sort: 'popular',
      page: 1,
    }),
  ])
  return {
    trending: popular.media,
    popular: popular.media,
    season: season.media,
    seasonTotal: season.total,
    fresh: fresh.media,
    top: top.media,
    seasonInfo,
  }
}

export async function shikimoriGetAiring(): Promise<AiringItem[]> {
  type CalEntry = {
    next_episode?: number
    next_episode_at?: string
    anime?: ShikimoriAnime
  }
  const cal = await fetchJson<CalEntry[]>(`${SHIKIMORI_BASE}/api/calendar`)
  const out: AiringItem[] = []
  for (const entry of Array.isArray(cal) ? cal : []) {
    if (!entry?.anime?.id || !entry.next_episode_at) continue
    const airingAt = Math.floor(Date.parse(entry.next_episode_at) / 1000)
    if (!Number.isFinite(airingAt) || airingAt <= 0) continue
    const m = mapShikimoriToMedia(entry.anime)
    if (!m) continue
    out.push({
      id: entry.anime.id * 1000 + (entry.next_episode ?? 1),
      episode: entry.next_episode ?? 1,
      airingAt,
      media: {
        id: m.id,
        isAdult: false,
        popularity: 5000,
        title: m.title,
        coverImage: { large: m.coverImage.large, color: null },
        format: m.format,
      },
    })
  }
  return out
}

export async function shikimoriGetDetail(malId: number, anilistId?: number): Promise<MediaDetail | null> {
  if (!Number.isInteger(malId) || malId <= 0) return null
  const data = await fetchJson<ShikimoriAnime>(`${SHIKIMORI_BASE}/api/animes/${malId}`)
  const base = mapShikimoriToMedia(data, anilistId)
  if (!base) return null
  return {
    ...base,
    source: null,
    streamingEpisodes: [],
    characters: { edges: [] },
    relations: { edges: [] },
    recommendations: { nodes: [] },
    airingSchedule: { nodes: [] },
  }
}

interface TvMazeShow {
  id: number
  name?: string
  type?: string
}

interface TvMazeEpisode {
  number?: number
  season?: number
  name?: string
  summary?: string | null
  airstamp?: string | null
  image?: { medium?: string; original?: string } | null
}

function stripHtml(text?: string | null): string | null {
  if (!text) return null
  const clean = text.replace(/<[^>]+>/g, '').trim()
  return clean || null
}

export async function tvMazeGetEpisodes(title: string): Promise<Episode[]> {
  if (!title.trim()) return []
  const shows = await fetchJson<Array<{ show?: TvMazeShow }>>(
    `${TVMAZE_BASE}/search/shows?q=${encodeURIComponent(title.trim())}`,
    5500,
  )
  const hit = (Array.isArray(shows) ? shows : []).find((s) => s.show?.id)?.show
  if (!hit?.id) return []
  const eps = await fetchJson<TvMazeEpisode[]>(`${TVMAZE_BASE}/shows/${hit.id}/episodes`, 5500)
  const nowSec = Math.floor(Date.now() / 1000)
  const seasonOne = (Array.isArray(eps) ? eps : []).filter((e) => (e.season ?? 1) === 1)
  const list = seasonOne.length > 0 ? seasonOne : Array.isArray(eps) ? eps : []
  return list
    .filter((e) => Number.isInteger(e.number) && (e.number ?? 0) > 0)
    .map((e) => {
      const airedAt = e.airstamp ? Math.floor(Date.parse(e.airstamp) / 1000) : null
      return {
        number: Number(e.number),
        title: e.name || null,
        brief: stripHtml(e.summary),
        thumbnail: e.image?.original ?? e.image?.medium ?? null,
        airedAt: airedAt && Number.isFinite(airedAt) ? airedAt : null,
        aired: airedAt ? airedAt < nowSec : true,
      }
    })
}

interface JikanAnime {
  mal_id: number
  title?: string
  title_english?: string | null
  title_japanese?: string | null
  synopsis?: string | null
  images?: { jpg?: { large_image_url?: string; image_url?: string } }
  score?: number | null
  episodes?: number | null
  status?: string | null
  season?: string | null
  year?: number | null
  type?: string | null
  genres?: Array<{ name?: string }>
  studios?: Array<{ name?: string }>
}

function mapJikanToMedia(j: JikanAnime, overrideAnilistId?: number): Media | null {
  if (!j?.mal_id) return null
  const img = j.images?.jpg?.large_image_url ?? j.images?.jpg?.image_url ?? null
  const status =
    j.status === 'Finished Airing'
      ? 'FINISHED'
      : j.status === 'Currently Airing'
        ? 'RELEASING'
        : j.status === 'Not yet aired'
          ? 'NOT_YET_RELEASED'
          : null
  return {
    id: overrideAnilistId || j.mal_id,
    idMal: j.mal_id,
    title: {
      english: j.title_english ?? j.title ?? null,
      romaji: j.title ?? null,
      native: j.title_japanese ?? null,
    },
    coverImage: { extraLarge: img, large: img, color: null },
    bannerImage: null,
    description: j.synopsis ?? null,
    genres: (j.genres || []).map((g) => g.name || '').filter(Boolean).slice(0, 5),
    averageScore: j.score ? Math.round(j.score * 10) : null,
    episodes: j.episodes ?? null,
    duration: null,
    status,
    season: j.season ? j.season.toUpperCase() : null,
    seasonYear: j.year ?? null,
    format: j.type ? j.type.toUpperCase() : null,
    studios: { nodes: (j.studios || []).map((s) => ({ name: s.name || '' })).filter((s) => Boolean(s.name)) },
    nextAiringEpisode: null,
  }
}

/** Optional short-timeout Jikan v4 fallback (never blocks primary chain). */
export async function jikanGetDetailOptional(malId: number, anilistId?: number): Promise<MediaDetail | null> {
  if (!Number.isInteger(malId) || malId <= 0) return null
  const res = await fetchJson<{ data?: JikanAnime }>(`${JIKAN_BASE}/anime/${malId}`, 4000)
  if (!res?.data) return null
  const base = mapJikanToMedia(res.data, anilistId)
  if (!base) return null
  return {
    ...base,
    source: null,
    streamingEpisodes: [],
    characters: { edges: [] },
    relations: { edges: [] },
    recommendations: { nodes: [] },
    airingSchedule: { nodes: [] },
  }
}

export async function jikanSearchOptional(q: string): Promise<Media[]> {
  if (!q.trim()) return []
  const res = await fetchJson<{ data?: JikanAnime[] }>(
    `${JIKAN_BASE}/anime?q=${encodeURIComponent(q.trim())}&limit=12&sfw=true`,
    4000,
  )
  return (res?.data || [])
    .map((item) => mapJikanToMedia(item))
    .filter((m): m is Media => Boolean(m))
}
