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
  let mediaStatus: string | null = null

  try {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'NyAnime/4.0 (+https://www.nyanime.qd.je)',
    }
    const qById = `query($id: Int) { Media(id: $id, type: ANIME) { id idMal status nextAiringEpisode { airingAt episode } } }`
    const qByMal = `query($idMal: Int) { Media(idMal: $idMal, type: ANIME) { id idMal status nextAiringEpisode { airingAt episode } } }`
    let media: { idMal?: number; status?: string; nextAiringEpisode?: { airingAt?: number; episode?: number } } | undefined
    const r = await providerFetch('https://graphql.anilist.co', {
      method: 'POST',
      headers,
      body: JSON.stringify({ query: qById, variables: { id: anilistId } }),
      timeoutMs: 5000,
    })
    if (r.ok) {
      const d = (await r.json()) as { data?: { Media?: typeof media } }
      media = d?.data?.Media
    }
    if (!media) {
      const rm = await providerFetch('https://graphql.anilist.co', {
        method: 'POST',
        headers,
        body: JSON.stringify({ query: qByMal, variables: { idMal: anilistId } }),
        timeoutMs: 5000,
      }).catch(() => null)
      if (rm?.ok) {
        const dm = (await rm.json()) as { data?: { Media?: typeof media } }
        media = dm?.data?.Media
      }
    }
    if (media?.idMal) resolvedMalId = media.idMal
    if (media?.status) mediaStatus = media.status
    if (media?.nextAiringEpisode?.airingAt) {
      result.nextEpisode = media.nextAiringEpisode.episode ?? null
      result.airingAt = media.nextAiringEpisode.airingAt
      result.source = 'anilist'
    }
  } catch {
    // Fall back to Jikan below
  }

  const isFinished = mediaStatus === 'FINISHED'
  const jikanLookupId = resolvedMalId || anilistId
  if (!isFinished && !result.airingAt && jikanLookupId) {
    try {
      const jr = await providerFetch(`https://api.jikan.moe/v4/anime/${jikanLookupId}`, {
        timeoutMs: 3000,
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
  } else if (!isFinished && jikanLookupId && !result.broadcast) {
    try {
      const jr = await providerFetch(`https://api.jikan.moe/v4/anime/${jikanLookupId}`, {
        timeoutMs: 3000,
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
    type AniListEpMedia = {
      id?: number
      idMal?: number | null
      episodes?: number | null
      status?: string
      startDate?: { year?: number; month?: number; day?: number }
      nextAiringEpisode?: { episode?: number }
      airingSchedule?: { nodes?: Array<{ episode?: number }> }
    }
    try {
      const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'NyAnime/4.0 (+https://www.nyanime.qd.je)',
      }
      const qById = `query($id: Int) { Media(id: $id, type: ANIME) { id idMal episodes status startDate { year month day } nextAiringEpisode { episode } airingSchedule(perPage: 50) { nodes { episode } } } }`
      const qByMal = `query($idMal: Int) { Media(idMal: $idMal, type: ANIME) { id idMal episodes status startDate { year month day } nextAiringEpisode { episode } airingSchedule(perPage: 50) { nodes { episode } } } }`
      let media: AniListEpMedia | undefined
      const r = await providerFetch('https://graphql.anilist.co', {
        method: 'POST',
        headers,
        body: JSON.stringify({ query: qById, variables: { id: numId } }),
        timeoutMs: 5000,
      })
      if (r.ok) {
        const d = (await r.json()) as { data?: { Media?: AniListEpMedia } }
        media = d?.data?.Media
      }
      if (!media) {
        const rm = await providerFetch('https://graphql.anilist.co', {
          method: 'POST',
          headers,
          body: JSON.stringify({ query: qByMal, variables: { idMal: numId } }),
          timeoutMs: 5000,
        }).catch(() => null)
        if (rm?.ok) {
          const dm = (await rm.json()) as { data?: { Media?: AniListEpMedia } }
          media = dm?.data?.Media
        }
      }
      if (media?.id) {
        canonicalId = String(media.id)
        malId = media.idMal ?? null
        const maxSched = (media.airingSchedule?.nodes || []).reduce((mx, n) => Math.max(mx, n.episode || 0), 0)
        let count = media.episodes || 0
        if (!count) {
          if (media.nextAiringEpisode?.episode) {
            count = media.nextAiringEpisode.episode
          } else if (maxSched > 0) {
            count = maxSched
          } else if (media.status === 'RELEASING' && media.startDate?.year && media.startDate?.month && media.startDate?.day) {
            const start = new Date(media.startDate.year, media.startDate.month - 1, media.startDate.day)
            const diffDays = Math.floor(Math.abs(Date.now() - start.getTime()) / (1000 * 60 * 60 * 24))
            count = Math.max(1, Math.floor(diffDays / 7) + 1)
          }
        }
        episodeCount = count
      }
    } catch {
      // Fallback to AniZip/Kitsu/Jikan below
    }

    if (episodeCount <= 0 || !malId) {
      try {
        const azr = await providerFetch(`https://api.ani.zip/mappings?anilist_id=${numId}`, { timeoutMs: 4500 })
        if (azr.ok) {
          const az = (await azr.json()) as {
            episodeCount?: number
            mappings?: { mal_id?: number; kitsu_id?: number }
            episodes?: Record<string, unknown>
          }
          if (!malId && az.mappings?.mal_id) malId = az.mappings.mal_id
          const maxAz = Object.keys(az.episodes || {})
            .filter((k) => /^\d+$/.test(k))
            .reduce((mx, k) => Math.max(mx, Number(k)), 0)
          if (episodeCount <= 0) {
            episodeCount = az.episodeCount || maxAz
          }
        }
      } catch {
        // Ignore
      }
    }

    if (episodeCount <= 0) {
      try {
        const kr = await providerFetch(
          `https://kitsu.io/api/edge/mappings?filter%5BexternalSite%5D=anilist%2Fanime&filter%5BexternalId%5D=${numId}&include=item`,
          { timeoutMs: 4500 }
        )
        if (kr.ok) {
          const kd = (await kr.json()) as {
            included?: Array<{ id?: string; attributes?: { episodeCount?: number | null; status?: string; startDate?: string } }>
          }
          const item = kd.included?.[0]
          const kCount = item?.attributes?.episodeCount
          if (typeof kCount === 'number' && kCount > 0) {
            episodeCount = kCount
          } else if (item?.id) {
            const ker = await providerFetch(`https://kitsu.io/api/edge/anime/${item.id}/episodes?page%5Blimit%5D=1`, { timeoutMs: 4000 }).catch(() => null)
            if (ker?.ok) {
              const ked = (await ker.json()) as { meta?: { count?: number } }
              if (ked.meta?.count && ked.meta.count > 0) episodeCount = ked.meta.count
            }
          }
        }
      } catch {
        // Ignore
      }
    }

    const jikanId = malId || numId
    if (episodeCount <= 0 && jikanId) {
      try {
        const jr = await providerFetch(`https://api.jikan.moe/v4/anime/${jikanId}`, {
          timeoutMs: 4500,
        })
        if (jr.ok) {
          const jd = (await jr.json()) as {
            data?: { episodes?: number | null; status?: string; airing?: boolean; aired?: { from?: string } }
          }
          const isAiring = jd?.data?.status === 'Currently Airing' || jd?.data?.airing === true
          const jikanEps = jd?.data?.episodes || 0
          if (jikanEps > episodeCount) {
            episodeCount = jikanEps
          } else if (isAiring && episodeCount === 0 && jd?.data?.aired?.from) {
            const start = new Date(jd.data.aired.from)
            const diffDays = Math.floor(Math.abs(Date.now() - start.getTime()) / (1000 * 60 * 60 * 24))
            episodeCount = Math.max(1, Math.floor(diffDays / 7) + 1)
          }
        }
      } catch {
        // Ignore
      }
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
