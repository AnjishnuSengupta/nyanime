/**
 * Unified Tiered Multi-Provider Orchestrator for NyAnime.
 * Ported from nyanime v3 server/providers/index.js.
 */
import * as zokoanime from './zokoanime'
import * as shiro from './shiro'
import * as hianime from './hianime'
import * as shonen from './shonen'
import * as animeheaven from './animeheaven'
import * as justanime from './justanime'
import * as megaplay from './megaplay'
import * as anikoto from './anikoto'
import * as kickassanime from './kickassanime'
import * as vidsrc from './vidsrc'
import * as torrent from './torrent'
import { fetchAniZipEpisodeDetails } from '../../metadata-fallback'
import { IS_WORKERD } from '../net'
import { providerFetch } from './http'
import type { ProviderContext, ProviderTitleContext } from './match'
import type { ProviderStreamSource } from './zokoanime'

interface ProviderModule {
  name: string
  tier: number
  resolve: (ctx: ProviderContext) => Promise<ProviderStreamSource[]>
}

// Lightweight JSON/XOR/AES APIs execute first to stay well below Cloudflare Worker CPU limits;
// multi-step HTML scrapers run only if fast providers yield nothing.
const FAST_TIER1_PROVIDERS: ProviderModule[] = [
  zokoanime,
  anikoto,
  kickassanime,
  shiro,
  megaplay,
  justanime,
  shonen,
]
const HTML_TIER1_PROVIDERS: ProviderModule[] = [hianime, animeheaven]
const TIER2_PROVIDERS: ProviderModule[] = [vidsrc]

const metadataCache = new Map<string, { data: CanonicalMetadata; ts: number }>()
const METADATA_CACHE_TTL = 60 * 60 * 1000

const providerCache = new Map<string, { data: ProviderStreamSource[]; ts: number }>()
const PROVIDER_CACHE_TTL = 90 * 1000

const torrentCache = new Map<string, { data: ProviderStreamSource[]; ts: number }>()
const TORRENT_CACHE_TTL = 3 * 60 * 1000

function setBounded<K, V>(map: Map<K, V>, key: K, val: V, maxEntries: number) {
  map.set(key, val)
  if (map.size > maxEntries) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
}

export interface CanonicalMetadata {
  anilistId: number | null
  malId: number | null
  titles: ProviderTitleContext & { synonyms: string[] }
  year: number | null
  episodeCount: number | null
  format: string
  season: number | null
  isMovie: boolean
}

function getFallbackMeta(rawId: number, fallback: Record<string, unknown> = {}): CanonicalMetadata {
  const num = Number(rawId) || null
  const isMovie = Boolean(fallback.isMovie) || fallback.format === 'MOVIE'
  return {
    anilistId: num,
    malId: fallback.malId ? Number(fallback.malId) : null,
    titles: {
      english: String(fallback.titleEn || fallback.title || ''),
      romaji: String(fallback.titleRo || fallback.titleEn || ''),
      native: '',
      synonyms: [],
    },
    year: fallback.year ? Number(fallback.year) : null,
    episodeCount: fallback.episodeCount ? Number(fallback.episodeCount) : null,
    format: String(fallback.format || (isMovie ? 'MOVIE' : 'TV')),
    season: null,
    isMovie,
  }
}

export async function resolveAnimeMetadata(
  rawId: string | number,
  fallback: Record<string, unknown> = {}
): Promise<CanonicalMetadata> {
  const numId = parseInt(String(rawId), 10)
  if (!numId || numId <= 0) {
    return getFallbackMeta(0, fallback)
  }

  const cacheKey = `${numId}:${fallback.malId || ''}`
  const cached = metadataCache.get(cacheKey)
  if (cached && Date.now() - cached.ts < METADATA_CACHE_TTL) {
    return cached.data
  }

  const hasClientMeta = Boolean(fallback.malId && (fallback.titleEn || fallback.titleRo))
  if (IS_WORKERD && hasClientMeta) {
    const fastMeta = getFallbackMeta(numId, fallback)
    setBounded(metadataCache, cacheKey, { data: fastMeta, ts: Date.now() }, 200)
    return fastMeta
  }

  interface AniListMediaMeta {
    id?: number
    idMal?: number | null
    format?: string
    episodes?: number | null
    seasonYear?: number | null
    synonyms?: string[]
    title?: { romaji?: string; english?: string; native?: string }
    startDate?: { year?: number | null }
  }

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': 'NyAnime/4.0 (+https://www.nyanime.qd.je)',
  }
  const fields = `id idMal format episodes seasonYear synonyms title { romaji english native } startDate { year }`
  const queryById = `query ($id: Int) { Media(id: $id, type: ANIME) { ${fields} } }`
  const queryByMal = `query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { ${fields} } }`

  try {
    let media: AniListMediaMeta | null | undefined
    const res = await providerFetch('https://graphql.anilist.co', {
      method: 'POST',
      headers,
      body: JSON.stringify({ query: queryById, variables: { id: numId } }),
      timeoutMs: 5000,
    })
    if (res.ok) {
      const json = (await res.json()) as { data?: { Media?: AniListMediaMeta | null } }
      media = json?.data?.Media
    }
    if (!media) {
      const malLookup = fallback.malId ? parseInt(String(fallback.malId), 10) : numId
      const malRes = await providerFetch('https://graphql.anilist.co', {
        method: 'POST',
        headers,
        body: JSON.stringify({ query: queryByMal, variables: { idMal: malLookup } }),
        timeoutMs: 5000,
      }).catch(() => null)
      if (malRes?.ok) {
        const malJson = (await malRes.json()) as { data?: { Media?: AniListMediaMeta | null } }
        media = malJson?.data?.Media
      }
    }

    if (media?.id) {
      const result: CanonicalMetadata = {
        anilistId: media.id,
        malId: media.idMal || (fallback.malId ? Number(fallback.malId) : null),
        titles: {
          english: media.title?.english || media.title?.romaji || String(fallback.titleEn || ''),
          romaji: media.title?.romaji || media.title?.english || String(fallback.titleRo || ''),
          native: media.title?.native || '',
          synonyms: Array.isArray(media.synonyms) ? media.synonyms : [],
        },
        year: media.seasonYear || media.startDate?.year || null,
        episodeCount: media.episodes || (fallback.episodeCount ? Number(fallback.episodeCount) : null),
        format: media.format || 'TV',
        season: null,
        isMovie: media.format === 'MOVIE' || Boolean(fallback.isMovie),
      }
      setBounded(metadataCache, cacheKey, { data: result, ts: Date.now() }, 200)
      return result
    }
  } catch {
    // Fall through to AniZip + fallback metadata
  }

  // Enrich with AniZip when AniList GraphQL is unreachable (e.g., Cloudflare Workers WAF 403)
  try {
    const { aniZip } = await fetchAniZipEpisodeDetails(numId)
    if (aniZip?.mappings) {
      const m = aniZip.mappings
      const titles = aniZip.titles || {}
      const fmt = String(m.type || fallback.format || (fallback.isMovie ? 'MOVIE' : 'TV')).toUpperCase()
      const result: CanonicalMetadata = {
        anilistId: m.anilist_id || numId,
        malId: m.mal_id || (fallback.malId ? Number(fallback.malId) : null),
        titles: {
          english: titles.en || String(fallback.titleEn || fallback.title || ''),
          romaji: titles['x-jat'] || String(fallback.titleRo || fallback.titleEn || ''),
          native: titles.ja || '',
          synonyms: [],
        },
        year: fallback.year ? Number(fallback.year) : null,
        episodeCount: aniZip.episodeCount || (fallback.episodeCount ? Number(fallback.episodeCount) : null),
        format: fmt,
        season: null,
        isMovie: fmt === 'MOVIE' || Boolean(fallback.isMovie),
      }
      setBounded(metadataCache, cacheKey, { data: result, ts: Date.now() }, 200)
      return result
    }
  } catch {
    // Ignore AniZip failure and return base fallback
  }

  return getFallbackMeta(numId, fallback)
}

function getProviderScore(source: ProviderStreamSource): number {
  let score = 0
  if (source.tier === 1) score += 100
  else if (source.tier === 2) score += 10

  if (source.type === 'hls' || source.isM3U8) score += 50
  else if (source.type === 'mp4') score += 30
  else if (source.type === 'embed') score += 5

  if (Array.isArray(source.subtitleTracks) && source.subtitleTracks.length > 0) score += 15

  switch (source.provider) {
    case 'zokoanime':
      score += 20
      break
    case 'anikoto':
      score += 19
      break
    case 'anikoto-bcdn':
      score += 19
      break
    case 'vidtube':
      score += 19
      break
    case 'megaplay':
      score += 18
      break
    case 'shiro':
      score += 18
      break
    case 'justanime':
      score += 17
      break
    case 'hianime':
      score += 16
      break
    case 'kickassanime':
      score += 18
      break
    case 'shonen':
      score += 14
      break
    case 'animeheaven':
      score += 10
      break
    case 'anikoto-embed':
      score += 8
      break
    default:
      break
  }
  return score
}

async function runProviderTier(
  providers: ProviderModule[],
  context: ProviderContext,
  timeoutMs: number
): Promise<ProviderStreamSource[]> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const effectiveSignal = context.signal
    ? AbortSignal.any([context.signal, controller.signal])
    : controller.signal

  try {
    const tasks = providers.map(async (p) => {
      const start = Date.now()
      try {
        const sources = await p.resolve({ ...context, signal: effectiveSignal })
        const latency = Date.now() - start
        return (Array.isArray(sources) ? sources : []).map((src) => ({
          ...src,
          providerName: src.provider || p.name,
          latency,
          score: getProviderScore({ ...src, provider: src.provider || p.name, tier: src.tier ?? p.tier }),
          tracks: Array.isArray(src.subtitleTracks) ? src.subtitleTracks : [],
        }))
      } catch {
        return [] as ProviderStreamSource[]
      }
    })

    const results = await Promise.allSettled(tasks)
    const collected: ProviderStreamSource[] = []
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value.length) {
        collected.push(...r.value)
      }
    }
    return collected
  } finally {
    clearTimeout(timer)
  }
}

export async function resolveAllProviders(context: ProviderContext): Promise<ProviderStreamSource[]> {
  const epNum = parseInt(String(context.episodeNumber || '1'), 10) || 1
  const audioKind = context.audioKind === 'dub' ? 'dub' : 'sub'
  const cacheKey = `${context.anilistId || context.malId || context.titles?.romaji}:${epNum}:${audioKind}`

  const cached = providerCache.get(cacheKey)
  if (cached && Date.now() - cached.ts < PROVIDER_CACHE_TTL) {
    return cached.data
  }

  let sources = await runProviderTier(FAST_TIER1_PROVIDERS, context, 7500)

  if (!sources.length) {
    sources = await runProviderTier(HTML_TIER1_PROVIDERS, context, 6500)
  }

  if (!sources.length) {
    sources = await runProviderTier(TIER2_PROVIDERS, context, 5000)
  }

  const seenUrls = new Set<string>()
  const deduped: ProviderStreamSource[] = []
  sources.sort((a, b) => (b.score || 0) - (a.score || 0) || (a.latency || 9999) - (b.latency || 9999))
  for (const s of sources) {
    if (!s.url) continue
    let key = s.url
    try {
      const parsed = new URL(s.url)
      key = `${parsed.origin}${parsed.pathname}`
    } catch {
      // Keep raw url
    }
    if (!seenUrls.has(key)) {
      seenUrls.add(key)
      deduped.push(s)
    }
  }

  if (deduped.length && (context.titles?.english || context.titles?.romaji || context.titleEn || context.titleRo)) {
    setBounded(providerCache, cacheKey, { data: deduped, ts: Date.now() }, 150)
  }

  return deduped
}

/**
 * Resolves a fallback torrent stream source separately from auto-selected servers.
 */
export async function resolveTorrentProvider(context: ProviderContext): Promise<ProviderStreamSource[]> {
  const epNum = parseInt(String(context.episodeNumber || '1'), 10) || 1
  const audioKind = context.audioKind === 'dub' ? 'dub' : 'sub'
  const cacheKey = `torrent:${context.anilistId || context.malId || context.titles?.romaji}:${epNum}:${audioKind}`

  const cached = torrentCache.get(cacheKey)
  if (cached && Date.now() - cached.ts < TORRENT_CACHE_TTL) {
    return cached.data
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 11000)
  const effectiveSignal = context.signal
    ? AbortSignal.any([context.signal, controller.signal])
    : controller.signal

  try {
    const results = await torrent.resolve({ ...context, signal: effectiveSignal })
    const normalized = (Array.isArray(results) ? results : []).map((src) => ({
      ...src,
      provider: 'torrent',
      providerName: 'torrent',
      quality: 'torrent',
      type: 'torrent' as const,
      tier: 3,
      score: 1,
    }))
    if (normalized.length > 0) {
      setBounded(torrentCache, cacheKey, { data: normalized, ts: Date.now() }, 100)
    }
    return normalized
  } catch {
    return []
  } finally {
    clearTimeout(timer)
  }
}
