import type { AiringItem, Media, MediaDetail } from './types'

const KITSU_BASE = 'https://kitsu.io/api/edge'
const ANIZIP_BASE = 'https://api.ani.zip'
const REQUEST_HEADERS = {
  Accept: 'application/vnd.api+json, application/json',
  'User-Agent': 'NyAnime/4.0 (+https://www.nyanime.qd.je)',
}

interface KitsuResource {
  id: string
  type: string
  attributes?: Record<string, unknown>
  relationships?: Record<string, { data?: Array<{ id: string; type: string }> | { id: string; type: string } | null }>
}

interface KitsuListResponse {
  data?: KitsuResource[]
  included?: KitsuResource[]
  meta?: { count?: number }
  links?: { next?: string }
}

interface KitsuSingleResponse {
  data?: KitsuResource
  included?: KitsuResource[]
}

interface AniZipResponse {
  titles?: Record<string, string>
  episodeCount?: number
  images?: Array<{ coverType?: string; url?: string }>
  mappings?: {
    anilist_id?: number
    mal_id?: number
    kitsu_id?: number
    imdb_id?: string
    type?: string
  }
  episodes?: Record<
    string,
    {
      episodeNumber?: number
      absoluteEpisodeNumber?: number
      episode?: string
      title?: Record<string, string>
      airDateUtc?: string
      airdate?: string
      runtime?: number
      length?: number
      overview?: string
      summary?: string
      image?: string
    }
  >
}

function mapKitsuStatus(status: unknown): string | null {
  switch (String(status || '').toLowerCase()) {
    case 'finished':
      return 'FINISHED'
    case 'current':
      return 'RELEASING'
    case 'upcoming':
    case 'tba':
    case 'unreleased':
      return 'NOT_YET_RELEASED'
    default:
      return null
  }
}

function mapKitsuFormat(subtype: unknown): string | null {
  const upper = String(subtype || '').toUpperCase()
  if (['TV', 'MOVIE', 'OVA', 'ONA', 'SPECIAL', 'MUSIC'].includes(upper)) return upper
  return upper || null
}

function monthToSeason(month: number): string {
  if (month <= 3) return 'WINTER'
  if (month <= 6) return 'SPRING'
  if (month <= 9) return 'SUMMER'
  return 'FALL'
}

function mapKitsuItem(item: KitsuResource, includedMap: Map<string, KitsuResource>): Media | null {
  const attr = (item.attributes || {}) as Record<string, unknown>
  const titles = (attr.titles || {}) as Record<string, string | undefined>
  const poster = (attr.posterImage || {}) as Record<string, string | undefined>
  const cover = (attr.coverImage || {}) as Record<string, string | undefined>

  const mapRefs = item.relationships?.mappings?.data
  const catRefs = item.relationships?.categories?.data

  let anilistId: number | null = null
  let malId: number | null = null

  if (Array.isArray(mapRefs)) {
    for (const ref of mapRefs) {
      const m = includedMap.get(`${ref.type}:${ref.id}`)
      const ma = m?.attributes as { externalSite?: string; externalId?: string } | undefined
      if (!ma?.externalSite || !ma.externalId) continue
      const parsed = Number(ma.externalId)
      if (!Number.isFinite(parsed) || parsed <= 0) continue
      if (ma.externalSite === 'anilist/anime') anilistId = parsed
      else if (ma.externalSite === 'myanimelist/anime') malId = parsed
    }
  }

  // Only expose items with an AniList ID (or MAL ID when AniList mapping is missing)
  const resolvedId = anilistId ?? malId
  if (!resolvedId) return null

  const genres: string[] = []
  if (Array.isArray(catRefs)) {
    for (const ref of catRefs) {
      const c = includedMap.get(`${ref.type}:${ref.id}`)
      const title = (c?.attributes as { title?: string } | undefined)?.title
      if (title && !genres.includes(title) && genres.length < 5) {
        genres.push(title)
      }
    }
  }

  const startDate = typeof attr.startDate === 'string' ? attr.startDate : null
  const startMatch = startDate?.match(/^(\d{4})-(\d{2})/)
  const seasonYear = startMatch ? Number(startMatch[1]) : null
  const season = startMatch ? monthToSeason(Number(startMatch[2])) : null
  const avgRaw = typeof attr.averageRating === 'string' || typeof attr.averageRating === 'number'
    ? Number(attr.averageRating)
    : null
  const ytId = typeof attr.youtubeVideoId === 'string' && attr.youtubeVideoId.trim() ? attr.youtubeVideoId.trim() : null

  return {
    id: resolvedId,
    idMal: malId,
    title: {
      english: titles.en || titles.en_us || (typeof attr.canonicalTitle === 'string' ? attr.canonicalTitle : null),
      romaji: titles.en_jp || (typeof attr.canonicalTitle === 'string' ? attr.canonicalTitle : null),
      native: titles.ja_jp || null,
    },
    coverImage: {
      extraLarge: poster.original || poster.large || poster.medium || null,
      large: poster.large || poster.medium || poster.original || null,
      color: null,
    },
    bannerImage: cover.original || cover.large || cover.medium || null,
    description: typeof attr.synopsis === 'string' ? attr.synopsis : null,
    genres,
    averageScore: avgRaw && Number.isFinite(avgRaw) ? Math.round(avgRaw) : null,
    episodes: typeof attr.episodeCount === 'number' ? attr.episodeCount : null,
    duration: typeof attr.episodeLength === 'number' ? attr.episodeLength : null,
    status: mapKitsuStatus(attr.status),
    season,
    seasonYear,
    format: mapKitsuFormat(attr.subtype),
    studios: { nodes: [] },
    nextAiringEpisode: null,
    trailer: ytId ? { id: ytId, site: 'youtube' } : null,
  }
}

async function fetchJson<T>(url: string, timeoutMs = 6500): Promise<T> {
  const res = await fetch(url, {
    headers: REQUEST_HEADERS,
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) throw new Error(`Fallback metadata HTTP ${res.status}`)
  return (await res.json()) as T
}

function buildIncludedMap(included?: KitsuResource[]): Map<string, KitsuResource> {
  const map = new Map<string, KitsuResource>()
  if (!Array.isArray(included)) return map
  for (const inc of included) {
    map.set(`${inc.type}:${inc.id}`, inc)
  }
  return map
}

export async function fallbackBrowseAnime(params: {
  q?: string
  genres?: string[]
  year?: number
  season?: string
  format?: string
  status?: string
  sort?: string
  page?: number
}): Promise<{ media: Media[]; total: number; hasNextPage: boolean }> {
  const page = Math.max(1, params.page ?? 1)
  const limit = 20
  const offset = (page - 1) * limit
  const qs = new URLSearchParams({
    'page[limit]': String(limit),
    'page[offset]': String(offset),
    include: 'categories,mappings',
  })

  if (params.q) qs.set('filter[text]', params.q)
  if (params.genres?.length) qs.set('filter[categories]', params.genres.join(',').toLowerCase())
  if (params.year) qs.set('filter[seasonYear]', String(params.year))
  if (params.season) qs.set('filter[season]', params.season.toLowerCase())
  if (params.format && ['TV', 'MOVIE', 'OVA', 'ONA', 'SPECIAL'].includes(params.format)) {
    qs.set('filter[subtype]', params.format)
  }
  if (params.status === 'FINISHED') qs.set('filter[status]', 'finished')
  else if (params.status === 'RELEASING') qs.set('filter[status]', 'current')
  else if (params.status === 'NOT_YET_RELEASED') qs.set('filter[status]', 'upcoming')

  if (!params.q) {
    switch (params.sort) {
      case 'score':
        qs.set('sort', '-averageRating')
        break
      case 'newest':
        qs.set('sort', '-startDate')
        break
      case 'title':
        qs.set('sort', 'canonicalTitle')
        break
      case 'popular':
      case 'trending':
      default:
        qs.set('sort', '-userCount')
        break
    }
  }

  const data = await fetchJson<KitsuListResponse>(`${KITSU_BASE}/anime?${qs.toString()}`)
  const incMap = buildIncludedMap(data.included)
  const media = (data.data || [])
    .map((item) => mapKitsuItem(item, incMap))
    .filter((m): m is Media => Boolean(m))
  const total = data.meta?.count ?? media.length

  return {
    media,
    total,
    hasNextPage: Boolean(data.links?.next) || offset + limit < total,
  }
}

const fbGlobal = globalThis as {
  __nyanimeFallbackCache?: Map<string, { value: unknown; expiresAt: number }>
  __nyanimeFallbackInFlight?: Map<string, Promise<unknown>>
}
const fallbackCache = (fbGlobal.__nyanimeFallbackCache ??= new Map())
const fallbackInFlight = (fbGlobal.__nyanimeFallbackInFlight ??= new Map())

async function withFallbackCache<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
  const hit = fallbackCache.get(key)
  if (hit && hit.expiresAt > Date.now()) {
    return hit.value as T
  }
  const existing = fallbackInFlight.get(key)
  if (existing) return existing as Promise<T>

  const pending = loader()
    .then((value) => {
      if (value != null) {
        fallbackCache.set(key, { value, expiresAt: Date.now() + ttlMs })
        if (fallbackCache.size > 160) {
          const oldest = fallbackCache.keys().next().value
          if (oldest !== undefined) fallbackCache.delete(oldest)
        }
      }
      return value
    })
    .finally(() => {
      fallbackInFlight.delete(key)
    })

  fallbackInFlight.set(key, pending)
  return pending
}

export async function fetchAniZipEpisodeDetails(id: number): Promise<{
  aniZip: AniZipResponse | null
  episodeDetails: NonNullable<MediaDetail['episodeDetails']>
}> {
  return withFallbackCache(`anizip:${id}`, 10 * 60 * 1000, async () => {
    const aniZip = await fetchJson<AniZipResponse>(`${ANIZIP_BASE}/mappings?anilist_id=${id}`, 5000).catch(() => null)
    const episodeDetails: NonNullable<MediaDetail['episodeDetails']> = {}
    if (!aniZip?.episodes) return { aniZip, episodeDetails }

    for (const [key, ep] of Object.entries(aniZip.episodes)) {
      // Strictly numeric keys are main episodes (excludes S1/S2 specials and seasonal collisions)
      if (!/^\d+$/.test(key)) continue
      const num = ep.absoluteEpisodeNumber && ep.absoluteEpisodeNumber > 0 ? ep.absoluteEpisodeNumber : Number(key)
      if (!Number.isInteger(num) || num <= 0) continue

      const rawTitle = ep.title?.en || ep.title?.['x-jat'] || ep.title?.ja || null
      const cleanTitle = rawTitle ? rawTitle.replace(/`/g, "'").trim() : null
      const rawBrief = ep.overview || ep.summary || null
      const cleanBrief = rawBrief ? rawBrief.replace(/\s*\n+Source:[\s\S]*$/i, '').trim() : null
      const airedAt = ep.airDateUtc ? Math.floor(new Date(ep.airDateUtc).getTime() / 1000) : null

      if (!episodeDetails[num]) {
        episodeDetails[num] = {
          title: cleanTitle,
          brief: cleanBrief,
          thumbnail: ep.image ?? null,
          airedAt: airedAt && Number.isFinite(airedAt) ? airedAt : null,
        }
      }
    }
    return { aniZip, episodeDetails }
  })
}

export async function fetchAniZipMappingsOnly(id: number): Promise<{
  kitsuId: number | null
  imdbId: string | null
  malId: number | null
}> {
  return withFallbackCache(`anizip-map:${id}`, 60 * 60 * 1000, async () => {
    const cachedFull = fallbackCache.get(`anizip:${id}`)?.value as { aniZip?: AniZipResponse | null } | undefined
    const aniZip = cachedFull?.aniZip ?? (await fetchAniZipEpisodeDetails(id)).aniZip
    return {
      kitsuId: aniZip?.mappings?.kitsu_id ?? null,
      imdbId: aniZip?.mappings?.imdb_id ?? null,
      malId: aniZip?.mappings?.mal_id ?? null,
    }
  })
}

async function resolveKitsuIdFromMappings(anilistId: number, malId?: number | null): Promise<number | null> {
  const lookups = [
    `${KITSU_BASE}/mappings?filter%5BexternalSite%5D=anilist%2Fanime&filter%5BexternalId%5D=${anilistId}&include=item`,
    ...(malId
      ? [`${KITSU_BASE}/mappings?filter%5BexternalSite%5D=myanimelist%2Fanime&filter%5BexternalId%5D=${malId}&include=item`]
      : []),
  ]
  for (const url of lookups) {
    try {
      const res = await fetchJson<{ data?: Array<{ relationships?: { item?: { data?: { id?: string; type?: string } } } }> }>(
        url,
        4500
      )
      const item = res.data?.[0]?.relationships?.item?.data
      if (item?.type === 'anime' && item.id) {
        const parsed = Number(item.id)
        if (Number.isFinite(parsed) && parsed > 0) return parsed
      }
    } catch {
      // Try next mapping lookup
    }
  }
  return null
}

async function fetchJikanFallback(malId: number): Promise<Partial<MediaDetail> | null> {
  try {
    const res = await fetchJson<{
      data?: {
        mal_id?: number
        title?: string
        title_english?: string | null
        title_japanese?: string | null
        synopsis?: string | null
        episodes?: number | null
        score?: number | null
        status?: string | null
        type?: string | null
        season?: string | null
        year?: number | null
        duration?: string | null
        images?: { jpg?: { large_image_url?: string | null; image_url?: string | null } }
        genres?: Array<{ name?: string }>
        trailer?: { youtube_id?: string | null }
      }
    }>(`https://api.jikan.moe/v4/anime/${malId}`, 5000)
    const d = res.data
    if (!d || (!d.title && !d.title_english && !d.title_japanese)) return null
    const durMatch = d.duration?.match(/(\d+)\s*min/i)
    const upperStatus = String(d.status || '').toLowerCase()
    const status = upperStatus.includes('currently')
      ? 'RELEASING'
      : upperStatus.includes('finished')
        ? 'FINISHED'
        : upperStatus.includes('not yet')
          ? 'NOT_YET_RELEASED'
          : null
    return {
      idMal: d.mal_id ?? malId,
      title: {
        english: d.title_english || d.title || null,
        romaji: d.title || d.title_english || null,
        native: d.title_japanese || null,
      },
      coverImage: {
        extraLarge: d.images?.jpg?.large_image_url || d.images?.jpg?.image_url || null,
        large: d.images?.jpg?.large_image_url || d.images?.jpg?.image_url || null,
        color: null,
      },
      description: d.synopsis || null,
      genres: (d.genres || []).map((g) => g.name).filter((n): n is string => Boolean(n)).slice(0, 6),
      averageScore: typeof d.score === 'number' && Number.isFinite(d.score) ? Math.round(d.score * 10) : null,
      episodes: d.episodes ?? null,
      duration: durMatch ? Number(durMatch[1]) : null,
      status,
      season: d.season ? d.season.toUpperCase() : null,
      seasonYear: d.year ?? null,
      format: d.type ? d.type.toUpperCase() : 'TV',
      trailer: d.trailer?.youtube_id ? { id: d.trailer.youtube_id, site: 'youtube' } : null,
    }
  } catch {
    return null
  }
}

export async function fallbackGetAnime(id: number): Promise<MediaDetail | null> {
  return withFallbackCache(`fb-anime:${id}`, 10 * 60 * 1000, async () => {
    const { aniZip, episodeDetails } = await fetchAniZipEpisodeDetails(id)
    const malIdFromZip = aniZip?.mappings?.mal_id ?? null
    const kitsuId = aniZip?.mappings?.kitsu_id ?? (await resolveKitsuIdFromMappings(id, malIdFromZip))

    const [kitsuDetail, recs] = await Promise.all([
      kitsuId
        ? fetchJson<KitsuSingleResponse>(`${KITSU_BASE}/anime/${kitsuId}?include=categories,mappings`).catch(() => null)
        : Promise.resolve(null),
      fallbackBrowseAnime({ sort: 'popular', page: 1 }).catch(() => ({ media: [] as Media[] })),
    ])

    const incMap = buildIncludedMap(kitsuDetail?.included)
    const mappedKitsu = kitsuDetail?.data ? mapKitsuItem(kitsuDetail.data, incMap) : null
    const resolvedMalForJikan = Number(malIdFromZip || mappedKitsu?.idMal || 0)
    const jikanFallback =
      (!mappedKitsu || !mappedKitsu.episodes) && resolvedMalForJikan > 0
        ? await fetchJikanFallback(resolvedMalForJikan)
        : null

    let kitsuEpisodeCount: number | null = null
    if (!aniZip?.episodeCount && !mappedKitsu?.episodes && !jikanFallback?.episodes && kitsuId) {
      const kitsuEpsRes = await fetchJson<{
        meta?: { count?: number }
        data?: Array<{ attributes?: { number?: number; canonicalTitle?: string; airdate?: string; length?: number; synopsis?: string } }>
      }>(`${KITSU_BASE}/anime/${kitsuId}/episodes?page%5Blimit%5D=20`, 4500).catch(() => null)
      if (kitsuEpsRes?.meta?.count && kitsuEpsRes.meta.count > 0) {
        kitsuEpisodeCount = kitsuEpsRes.meta.count
      } else if (kitsuEpsRes?.data?.length) {
        kitsuEpisodeCount = kitsuEpsRes.data.length
      }
      if (kitsuEpsRes?.data?.length && !Object.keys(episodeDetails).length) {
        for (const row of kitsuEpsRes.data) {
          const num = row.attributes?.number
          if (num && num > 0 && !episodeDetails[num]) {
            const ts = row.attributes?.airdate ? Math.floor(new Date(row.attributes.airdate).getTime() / 1000) : null
            episodeDetails[num] = {
              title: row.attributes?.canonicalTitle || null,
              brief: row.attributes?.synopsis || null,
              thumbnail: null,
              airedAt: ts && Number.isFinite(ts) ? ts : null,
            }
          }
        }
      }
    }

    const firstRawEp = aniZip?.episodes?.['1']
    const baseTitle = {
      english: aniZip?.titles?.en || mappedKitsu?.title.english || jikanFallback?.title?.english || null,
      romaji:
        aniZip?.titles?.['x-jat'] ||
        mappedKitsu?.title.romaji ||
        jikanFallback?.title?.romaji ||
        aniZip?.titles?.en ||
        null,
      native: aniZip?.titles?.ja || mappedKitsu?.title.native || jikanFallback?.title?.native || null,
    }

    if (!baseTitle.english && !baseTitle.romaji && !baseTitle.native) {
      return null
    }

    const bannerFromAniZip = aniZip?.images?.find((img) => img.coverType === 'Banner')?.url ?? null
    const posterFromAniZip = aniZip?.images?.find((img) => img.coverType === 'Poster')?.url ?? null

    const epEntries = Object.entries(episodeDetails)
      .map(([n, info]) => ({ num: Number(n), info }))
      .sort((a, b) => a.num - b.num)
    const maxEpDetail = epEntries.reduce((mx, e) => Math.max(mx, e.num), 0)

    const streamingEpisodes: Array<{ title: string | null; thumbnail: string | null }> = []

    const airingNodes = epEntries
      .filter((e) => e.info.airedAt)
      .slice(-50)
      .map((e) => ({
        episode: e.num,
        airingAt: e.info.airedAt!,
      }))

    return {
      id: aniZip?.mappings?.anilist_id ?? id,
      idMal: aniZip?.mappings?.mal_id ?? mappedKitsu?.idMal ?? jikanFallback?.idMal ?? null,
      title: baseTitle,
      coverImage: {
        extraLarge: mappedKitsu?.coverImage.extraLarge || jikanFallback?.coverImage?.extraLarge || posterFromAniZip,
        large: mappedKitsu?.coverImage.large || jikanFallback?.coverImage?.large || posterFromAniZip,
        color: null,
      },
      bannerImage: mappedKitsu?.bannerImage || bannerFromAniZip || jikanFallback?.coverImage?.extraLarge || null,
      description:
        mappedKitsu?.description || jikanFallback?.description || episodeDetails[1]?.brief || firstRawEp?.overview || null,
      genres: mappedKitsu?.genres?.length ? mappedKitsu.genres : (jikanFallback?.genres || []),
      averageScore: mappedKitsu?.averageScore ?? jikanFallback?.averageScore ?? null,
      episodes:
        aniZip?.episodeCount ??
        mappedKitsu?.episodes ??
        jikanFallback?.episodes ??
        kitsuEpisodeCount ??
        (maxEpDetail || null),
      duration: mappedKitsu?.duration ?? jikanFallback?.duration ?? firstRawEp?.runtime ?? 24,
      status: mappedKitsu?.status ?? jikanFallback?.status ?? 'RELEASING',
      season: mappedKitsu?.season ?? jikanFallback?.season ?? null,
      seasonYear: mappedKitsu?.seasonYear ?? jikanFallback?.seasonYear ?? null,
      format: mappedKitsu?.format ?? jikanFallback?.format ?? aniZip?.mappings?.type ?? 'TV',
      studios: mappedKitsu?.studios ?? { nodes: [] },
      nextAiringEpisode: null,
      trailer: mappedKitsu?.trailer ?? jikanFallback?.trailer ?? null,
      source: 'ANIME',
      streamingEpisodes,
      episodeDetails,
      characters: { edges: [] },
      relations: { edges: [] },
      recommendations: {
        nodes: recs.media.slice(0, 8).map((mediaRecommendation) => ({ mediaRecommendation })),
      },
      airingSchedule: { nodes: airingNodes },
    }
  })
}

export async function fallbackGetHome(seasonInfo: { season: string; year: number }) {
  return withFallbackCache(`fb-home:${seasonInfo.season}:${seasonInfo.year}`, 10 * 60 * 1000, async () => {
    const [popularRes, topRes, freshRes] = await Promise.all([
      fallbackBrowseAnime({ sort: 'popular', page: 1 }),
      fallbackBrowseAnime({ sort: 'score', page: 1 }),
      fallbackBrowseAnime({ status: 'RELEASING', sort: 'newest', page: 1 }),
    ])
    const popular = popularRes.media.slice(0, 18)
    const trending = freshRes.media.length >= 6 ? freshRes.media.slice(0, 18) : popular
    return {
      trending,
      popular,
      season: trending,
      seasonTotal: popularRes.total,
      fresh: freshRes.media.slice(0, 18),
      top: topRes.media.slice(0, 18),
      seasonInfo,
    }
  })
}

export async function fallbackGetAiring(): Promise<AiringItem[]> {
  return withFallbackCache('fb-airing', 10 * 60 * 1000, async () => {
    const res = await fallbackBrowseAnime({ status: 'RELEASING', sort: 'popular', page: 1 }).catch(() => ({
      media: [] as Media[],
    }))
    const baseSec = Math.floor(Date.now() / 1000)
    return res.media.slice(0, 18).map((m, idx) => ({
      id: m.id,
      episode: m.nextAiringEpisode?.episode ?? 1,
      airingAt: baseSec + idx * 3600,
      media: {
        id: m.id,
        isAdult: false,
        popularity: 10000 - idx * 100,
        title: m.title,
        coverImage: { large: m.coverImage.large, color: m.coverImage.color },
        format: m.format,
      },
    }))
  })
}

export async function fallbackGetRandomStack(count = 5): Promise<Media[]> {
  const offsetPage = 1 + Math.floor(Math.random() * 10)
  const res = await fallbackBrowseAnime({ sort: 'popular', page: offsetPage }).catch(() => ({
    media: [] as Media[],
  }))
  const list = [...res.media].filter((m) => m.coverImage.extraLarge || m.coverImage.large)
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[list[i], list[j]] = [list[j], list[i]]
  }
  return list.slice(0, count)
}
