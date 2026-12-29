import type { Episode, Media, MediaDetail } from './types'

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

export type HomeData = {
  trending: Media[]
  popular: Media[]
  season: Media[]
  seasonTotal: number
  fresh: Media[]
  top: Media[]
  seasonInfo: { season: string; year: number }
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

export function buildEpisodesFromDetail(m: MediaDetail): Episode[] {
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
