/**
 * Episode count & next-episode release countdown cascade (AniList + Jikan broadcast fallback).
 * Uses providerFetch so all upstream lookups go through Cloudflare/Google custom DNS + keepAlive.
 */
import { providerFetch } from './providers/http'

export interface NextEpisodeResult {
  anilistId: number
  nextEpisode: number | null
  airingAt: number | null
  source: 'anilist' | 'jikan_broadcast' | null
  broadcast: string | null
}

const nextEpisodeCache = new Map<string, { data: Omit<NextEpisodeResult, 'anilistId'>; ts: number }>()
const NEXT_EP_TTL = 30 * 60 * 1000

const episodeCache = new Map<string, { data: unknown; ts: number }>()
const EPISODE_CACHE_TTL = 15 * 60 * 1000
const MAPPING_CACHE_TTL = 60 * 60 * 1000

export function computeNextBroadcastTimestamp(dayName: string, timeStr: string): number | null {
  const DAY_MAP: Record<string, number> = {
    sundays: 0,
    mondays: 1,
    tuesdays: 2,
    wednesdays: 3,
    thursdays: 4,
    fridays: 5,
    saturdays: 6,
  }
  const targetDay = DAY_MAP[dayName.toLowerCase()]
  if (targetDay === undefined || !timeStr) return null

  const [hours, minutes] = timeStr.split(':').map(Number)
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return null

  const JST_OFFSET_MS = 9 * 60 * 60 * 1000
  const nowUtcMs = Date.now()
  const nowJstMs = nowUtcMs + JST_OFFSET_MS
  const nowJst = new Date(nowJstMs)
  const currentDayJst = nowJst.getUTCDay()

  let daysUntil = (targetDay - currentDayJst + 7) % 7
  if (daysUntil === 0) {
    const broadcastTodayMs = Date.UTC(
      nowJst.getUTCFullYear(),
      nowJst.getUTCMonth(),
      nowJst.getUTCDate(),
      hours - 9,
      minutes
    )
    if (broadcastTodayMs <= nowUtcMs + 60_000) daysUntil = 7
  }

  const nextBroadcastMs =
    Date.UTC(
      nowJst.getUTCFullYear(),
      nowJst.getUTCMonth(),
      nowJst.getUTCDate(),
      hours - 9,
      minutes
    ) +
    daysUntil * 24 * 60 * 60 * 1000

  return Math.floor(nextBroadcastMs / 1000)
}

export async function getNextEpisodeForId(rawId: string | number): Promise<NextEpisodeResult> {
  const anilistId = parseInt(String(rawId), 10)
  const cacheKey = `next_ep:${anilistId}`
  const cached = nextEpisodeCache.get(cacheKey)
  if (cached && Date.now() - cached.ts < NEXT_EP_TTL) {
    return { anilistId, ...cached.data }
  }

  const result: Omit<NextEpisodeResult, 'anilistId'> = {
    nextEpisode: null,
    airingAt: null,
    source: null,
    broadcast: null,
  }
  let resolvedMalId: number | null = null

  try {
    const r = await providerFetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        query: `query($id: Int, $idMal: Int) {
          byId: Media(id: $id, type: ANIME) {
            id idMal status
            nextAiringEpisode { airingAt episode }
          }
          byMal: Media(idMal: $idMal, type: ANIME) {
            id idMal status
            nextAiringEpisode { airingAt episode }
          }
        }`,
        variables: { id: anilistId, idMal: anilistId },
      }),
      timeoutMs: 5000,
    })
    const d = (await r.json()) as {
      data?: {
        byId?: { idMal?: number; nextAiringEpisode?: { airingAt?: number; episode?: number } }
        byMal?: { idMal?: number; nextAiringEpisode?: { airingAt?: number; episode?: number } }
      }
    }
    const media = d?.data?.byId || d?.data?.byMal
    if (media?.idMal) resolvedMalId = media.idMal
    if (media?.nextAiringEpisode?.airingAt) {
      result.nextEpisode = media.nextAiringEpisode.episode ?? null
      result.airingAt = media.nextAiringEpisode.airingAt
      result.source = 'anilist'
    }
  } catch {
    // Fall back to Jikan below
  }

  const jikanLookupId = resolvedMalId || anilistId
  if (!result.airingAt && jikanLookupId) {
    try {
      const jr = await providerFetch(`https://api.jikan.moe/v4/anime/${jikanLookupId}`, {
        timeoutMs: 5000,
      })
      if (jr.ok) {
        const jd = (await jr.json()) as {
          data?: { status?: string; broadcast?: { day?: string; time?: string; string?: string } }
        }
        const data = jd?.data
        if (data?.status === 'Currently Airing' && data?.broadcast?.day && data?.broadcast?.time) {
          const airingAt = computeNextBroadcastTimestamp(data.broadcast.day, data.broadcast.time)
          if (airingAt) {
            result.airingAt = airingAt
            result.source = 'jikan_broadcast'
            result.broadcast =
              data.broadcast.string || `${data.broadcast.day} at ${data.broadcast.time} (JST)`
          }
        }
      }
    } catch {
      // Ignore
    }
  } else if (jikanLookupId && !result.broadcast) {
    try {
      const jr = await providerFetch(`https://api.jikan.moe/v4/anime/${jikanLookupId}`, {
        timeoutMs: 5000,
      })
      if (jr.ok) {
        const jd = (await jr.json()) as { data?: { broadcast?: { string?: string } } }
        if (jd?.data?.broadcast?.string) result.broadcast = jd.data.broadcast.string
      }
    } catch {
      // Ignore
    }
  }

  nextEpisodeCache.set(cacheKey, { data: result, ts: Date.now() })
  return { anilistId, ...result }
}

export async function getEpisodesForAnime(
  rawId: string,
  audioType: 'sub' | 'dub'
): Promise<{ episodes: Array<{ id: string; number: number; title: string; episodeId: number }> } | null> {
  const numId = parseInt(rawId, 10)
  const mappingKey = `map:${numId}`
  let canonicalId = rawId
  let episodeCount = 0
  let malId: number | null = null

  const cachedMap = episodeCache.get(mappingKey) as
    | { data: { id: string; malId: number | null; episodeCount: number }; ts: number }
    | undefined
  if (cachedMap && Date.now() - cachedMap.ts < MAPPING_CACHE_TTL) {
    canonicalId = cachedMap.data.id
    malId = cachedMap.data.malId
    episodeCount = cachedMap.data.episodeCount
  } else {
    try {
      const r = await providerFetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          query: `query($id: Int, $idMal: Int) {
            byId: Media(id: $id, type: ANIME) {
              id idMal episodes status
              startDate { year month day }
              nextAiringEpisode { episode }
            }
            byMal: Media(idMal: $idMal, type: ANIME) {
              id idMal episodes status
              startDate { year month day }
              nextAiringEpisode { episode }
            }
          }`,
          variables: { id: numId, idMal: numId },
        }),
        timeoutMs: 5000,
      })
      const d = (await r.json()) as {
        data?: {
          byId?: {
            id?: number
            idMal?: number | null
            episodes?: number | null
            status?: string
            startDate?: { year?: number; month?: number; day?: number }
            nextAiringEpisode?: { episode?: number }
          }
          byMal?: {
            id?: number
            idMal?: number | null
            episodes?: number | null
            status?: string
            startDate?: { year?: number; month?: number; day?: number }
            nextAiringEpisode?: { episode?: number }
          }
        }
      }
      const media = d?.data?.byId || d?.data?.byMal
      if (media?.id) {
        canonicalId = String(media.id)
        malId = media.idMal ?? null
        let count = media.episodes || 0
        if (media.status === 'RELEASING') {
          if (media.nextAiringEpisode?.episode) {
            count = Math.max(0, media.nextAiringEpisode.episode - 1)
          } else if (media.startDate?.year && media.startDate?.month && media.startDate?.day) {
            const start = new Date(media.startDate.year, media.startDate.month - 1, media.startDate.day)
            const diffDays = Math.floor(Math.abs(Date.now() - start.getTime()) / (1000 * 60 * 60 * 24))
            const calc = Math.floor(diffDays / 7) + 1
            count = Math.min(calc, media.episodes || 9999)
          }
        }
        episodeCount = count
      }
    } catch {
      // Fallback to Jikan below
    }

    const jikanId = malId || numId
    try {
      const jr = await providerFetch(`https://api.jikan.moe/v4/anime/${jikanId}`, {
        timeoutMs: 5000,
      })
      if (jr.ok) {
        const jd = (await jr.json()) as {
          data?: { episodes?: number | null; status?: string; airing?: boolean; aired?: { from?: string } }
        }
        const isAiring = jd?.data?.status === 'Currently Airing' || jd?.data?.airing === true
        const jikanEps = jd?.data?.episodes || 0
        if (!isAiring && jikanEps > episodeCount) {
          episodeCount = jikanEps
        } else if (isAiring && episodeCount === 0 && jd?.data?.aired?.from) {
          const start = new Date(jd.data.aired.from)
          const diffDays = Math.floor(Math.abs(Date.now() - start.getTime()) / (1000 * 60 * 60 * 24))
          episodeCount = Math.min(Math.floor(diffDays / 7) + 1, jikanEps || 9999)
        }
      }
    } catch {
      // Ignore
    }

    episodeCache.set(mappingKey, {
      data: { id: canonicalId, malId, episodeCount },
      ts: Date.now(),
    })
  }

  const key = `episodes:${canonicalId}:${audioType}`
  const cached = episodeCache.get(key) as
    | { data: { episodes: Array<{ id: string; number: number; title: string; episodeId: number }> }; ts: number }
    | undefined
  if (cached && Date.now() - cached.ts < EPISODE_CACHE_TTL) {
    return cached.data
  }

  if (episodeCount <= 0) return null

  const episodes = Array.from({ length: episodeCount }, (_, i) => ({
    id: `ep-${i + 1}`,
    number: i + 1,
    title: `Episode ${i + 1}`,
    episodeId: i + 1,
  }))
  const data = { episodes }
  episodeCache.set(key, { data, ts: Date.now() })
  return data
}
