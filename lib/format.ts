import type { Media, Title } from './types'

export function displayTitle(title: Title) {
  return title.english || title.romaji || title.native || 'Untitled'
}

export function altTitle(title: Title) {
  const main = displayTitle(title)
  return title.romaji && title.romaji !== main ? title.romaji : null
}

export function scoreLabel(score: number | null | undefined) {
  return score ? (score / 10).toFixed(1) : null
}

const FORMATS: Record<string, string> = {
  TV: 'TV',
  TV_SHORT: 'TV Short',
  MOVIE: 'Movie',
  SPECIAL: 'Special',
  OVA: 'OVA',
  ONA: 'ONA',
  MUSIC: 'Music',
}
export function formatLabel(format: string | null | undefined) {
  return format ? (FORMATS[format] ?? format) : null
}

const STATUSES: Record<string, string> = {
  RELEASING: 'Airing',
  FINISHED: 'Finished',
  NOT_YET_RELEASED: 'Upcoming',
  CANCELLED: 'Cancelled',
  HIATUS: 'Hiatus',
}
export function statusLabel(status: string | null | undefined) {
  return status ? (STATUSES[status] ?? status) : null
}

export function seasonLabel(season: string | null | undefined, year: number | null | undefined) {
  if (!season && !year) return null
  const s = season ? season.charAt(0) + season.slice(1).toLowerCase() : ''
  return [s, year].filter(Boolean).join(' ')
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&quot;': '"',
  '&#039;': "'",
  '&#39;': "'",
  '&apos;': "'",
  '&lt;': '<',
  '&gt;': '>',
  '&nbsp;': ' ',
  '&mdash;': ', ',
  '&ndash;': '-',
  '&hellip;': '...',
}

export function cleanDescription(html: string | null | undefined): string[] {
  if (!html) return []
  const text = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&[a-z#0-9]+;/gi, (e) => ENTITIES[e.toLowerCase()] ?? '')
  return text
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean)
}

export function shortDescription(html: string | null | undefined) {
  return cleanDescription(html)[0] ?? ''
}

export function metaLine(m: Media) {
  return [
    scoreLabel(m.averageScore) ? `${scoreLabel(m.averageScore)}` : null,
    formatLabel(m.format),
    m.seasonYear,
    m.episodes ? `${m.episodes} eps` : null,
  ].filter(Boolean)
}

export function countdownParts(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${d}d ${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m`
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`
  return `${m}m`
}

/** Strips large nested server-only arrays before passing Media to Client Components. */
export function toClientMedia(m: Media): Media {
  return {
    id: m.id,
    idMal: m.idMal,
    title: m.title,
    coverImage: m.coverImage,
    bannerImage: m.bannerImage,
    description: m.description,
    genres: m.genres,
    averageScore: m.averageScore,
    episodes: m.episodes,
    duration: m.duration,
    status: m.status,
    season: m.season,
    seasonYear: m.seasonYear,
    format: m.format,
    studios: m.studios,
    nextAiringEpisode: m.nextAiringEpisode,
    trailer: m.trailer ?? null,
  }
}
