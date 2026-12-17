import { DEFAULT_UA, providerFetch } from './http'
import { findBestMatch, type ProviderContext } from './match'
import { extractMegaPlayFromEmbedUrl } from './megaplay'
import type { ProviderStreamSource } from './zokoanime'

export const name = 'anikoto'
export const tier = 1

const ANIKOTO_WEB_BASE = 'https://anikototv.to'
const ANIKOTO_API_BASE = 'https://anikotoapi.site'
const ANIKOTO_PUBLIC_API_BASE = 'https://ani-koto-api-three.vercel.app/api'

interface AnikotoCandidate {
  id: string
  title: string
  subCount: number | null
  dubCount: number | null
  slug?: string
}

interface AnikotoSeriesResponse {
  ok?: boolean
  data?: {
    episodes?: Array<{
      number?: number
      episode_embed_id?: string
      embed_url?: {
        sub?: string
        dub?: string
      }
    }>
  }
}

interface VercelAnikotoSearchResponse {
  success?: boolean
  results?: {
    data?: Array<{
      slug?: string
      animeId?: string | number
      title?: string
      japaneseTitle?: string
      sub?: number
      dub?: number
    }>
  }
}

interface VercelAnikotoEpisodesResponse {
  success?: boolean
  results?: {
    episodes?: Array<{
      episode_no?: number
      server_ids?: string
    }>
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim()
}

function parseAnikotoSearchHtml(html: string): AnikotoCandidate[] {
  const results: AnikotoCandidate[] = []
  const seen = new Set<string>()
  const chunks = html.split('<div class="item')

  for (let i = 1; i < chunks.length; i++) {
    const chunk = chunks[i]
    const idMatch = chunk.match(/data-tip="(\d+)"/)
    if (!idMatch) continue
    const id = idMatch[1]
    if (seen.has(id)) continue

    const nameMatch =
      chunk.match(/class="name[^"]*"[^>]*>([^<]+)</) ||
      chunk.match(/<img[^>]+alt="([^"]+)"/)
    const title = nameMatch ? decodeHtmlEntities(nameMatch[1]) : ''
    if (!title) continue

    const subMatch = chunk.match(/class="ep-status sub"[^>]*>\s*<span>\s*(\d+)/)
    const dubMatch = chunk.match(/class="ep-status dub"[^>]*>\s*<span>\s*(\d+)/)
    const hrefMatch = chunk.match(/href="https?:\/\/[^/]+\/watch\/([^"/]+)/)

    seen.add(id)
    results.push({
      id,
      title,
      subCount: subMatch ? parseInt(subMatch[1], 10) : null,
      dubCount: dubMatch ? parseInt(dubMatch[1], 10) : null,
      slug: hrefMatch?.[1],
    })
  }
  return results
}

async function fetchWebAnikotoSearch(query: string, signal?: AbortSignal): Promise<AnikotoCandidate[]> {
  const res = await providerFetch(`${ANIKOTO_WEB_BASE}/filter?keyword=${encodeURIComponent(query)}`, {
    headers: {
      'User-Agent': DEFAULT_UA,
      Referer: `${ANIKOTO_WEB_BASE}/`,
    },
    timeoutMs: 3000,
    signal,
  })
  if (!res.ok) return []
  const parsed = parseAnikotoSearchHtml(await res.text())
  return parsed.length > 0 ? parsed : []
}

async function fetchPublicAnikotoSearch(query: string, signal?: AbortSignal): Promise<AnikotoCandidate[]> {
  const res = await providerFetch(`${ANIKOTO_PUBLIC_API_BASE}/search?keyword=${encodeURIComponent(query)}`, {
    headers: { Accept: 'application/json', 'User-Agent': DEFAULT_UA },
    timeoutMs: 4200,
    signal,
  })
  if (!res.ok) return []
  const json = (await res.json()) as VercelAnikotoSearchResponse
  const list = json.results?.data || []
  return list
    .filter((item) => item.animeId && item.title)
    .map((item) => ({
      id: String(item.animeId),
      title: String(item.title),
      subCount: typeof item.sub === 'number' ? item.sub : null,
      dubCount: typeof item.dub === 'number' ? item.dub : null,
      slug: item.slug ? String(item.slug).replace(/\/ep-\d+$/, '') : undefined,
    }))
}

async function searchAnikoto(query: string, signal?: AbortSignal): Promise<AnikotoCandidate[]> {
  // Query the fast JSON mirror in parallel with web HTML so Cloudflare/WAF timeouts on anikototv.to never stall resolution
  const [apiRes, webRes] = await Promise.allSettled([
    fetchPublicAnikotoSearch(query, signal),
    fetchWebAnikotoSearch(query, signal),
  ])
  if (apiRes.status === 'fulfilled' && apiRes.value.length > 0) return apiRes.value
  if (webRes.status === 'fulfilled' && webRes.value.length > 0) return webRes.value
  return []
}

async function resolveEpisodeEmbedUrl(
  candidate: AnikotoCandidate,
  episodeNumber: number,
  audioKind: 'sub' | 'dub',
  signal?: AbortSignal
): Promise<string | null> {
  try {
    const res = await providerFetch(`${ANIKOTO_API_BASE}/series/${encodeURIComponent(candidate.id)}`, {
      headers: {
        Accept: 'application/json',
        'User-Agent': DEFAULT_UA,
        Referer: `${ANIKOTO_WEB_BASE}/`,
      },
      timeoutMs: 5500,
      signal,
    })
    if (res.ok) {
      const data = (await res.json()) as AnikotoSeriesResponse
      const episodes = data.ok && Array.isArray(data.data?.episodes) ? data.data.episodes : []
      const ep = episodes.find((item) => Number(item.number) === episodeNumber)
      const directEmbed = audioKind === 'dub' ? ep?.embed_url?.dub : ep?.embed_url?.sub
      if (directEmbed) return directEmbed
      if (ep?.episode_embed_id) {
        return `https://megaplay.buzz/stream/s-2/${ep.episode_embed_id}/${audioKind}`
      }
    }
  } catch {
    // Fall back to public Anikoto episodes + servers chain when slug is known
  }

  if (!candidate.slug) return null
  try {
    const epsRes = await providerFetch(
      `${ANIKOTO_PUBLIC_API_BASE}/episodes/${encodeURIComponent(candidate.slug)}`,
      { headers: { Accept: 'application/json', 'User-Agent': DEFAULT_UA }, timeoutMs: 5000, signal }
    )
    if (!epsRes.ok) return null
    const epsJson = (await epsRes.json()) as VercelAnikotoEpisodesResponse
    const ep = epsJson.results?.episodes?.find((item) => Number(item.episode_no) === episodeNumber)
    if (!ep?.server_ids) return null

    const srvRes = await providerFetch(
      `${ANIKOTO_PUBLIC_API_BASE}/servers?ids=${encodeURIComponent(ep.server_ids)}`,
      { headers: { Accept: 'application/json', 'User-Agent': DEFAULT_UA }, timeoutMs: 5000, signal }
    )
    if (!srvRes.ok) return null
    const srvJson = (await srvRes.json()) as {
      results?: Array<{ type?: string; link_id?: string }>
    }
    const matchingSrv = srvJson.results?.find(
      (s) => (s.type || '').toLowerCase() === audioKind && Boolean(s.link_id)
    )
    if (!matchingSrv?.link_id) return null

    const streamRes = await providerFetch(
      `${ANIKOTO_PUBLIC_API_BASE}/stream?id=${encodeURIComponent(matchingSrv.link_id)}`,
      { headers: { Accept: 'application/json', 'User-Agent': DEFAULT_UA }, timeoutMs: 5000, signal }
    )
    if (!streamRes.ok) return null
    const streamJson = (await streamRes.json()) as { results?: { url?: string | null } }
    return streamJson.results?.url || null
  } catch {
    return null
  }
}

function buildAnikotoQueries(context: ProviderContext): string[] {
  const raw = [
    context.titles?.english,
    context.titles?.romaji,
    context.titleEn,
    context.titleRo,
    context.title,
    ...(context.titles?.synonyms ?? []),
  ]
  const out: string[] = []
  const seen = new Set<string>()
  const pushUnique = (val: string) => {
    const clean = val.trim()
    const key = clean.toLowerCase()
    if (clean.length >= 3 && !seen.has(key)) {
      seen.add(key)
      out.push(clean)
    }
  }
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const clean = item.trim()
    if (!clean) continue
    pushUnique(clean)
    // Add short prefix before subtitle punctuation or long light-novel tails
    const stripped = clean.split(/[:\-–—~]/)[0]?.trim()
    if (stripped && stripped.length >= 6) pushUnique(stripped)
    const words = clean.split(/\s+/)
    if (words.length > 5) pushUnique(words.slice(0, 4).join(' '))
    if (out.length >= 4) break
  }
  return out.slice(0, 4)
}

export async function resolve(context: ProviderContext): Promise<ProviderStreamSource[]> {
  const epNum = parseInt(String(context.episodeNumber ?? '1'), 10) || 1
  const audio = context.audioKind === 'dub' ? 'dub' : 'sub'
  const queries = buildAnikotoQueries(context)
  if (queries.length === 0) throw new Error('Title required for Anikoto')

  let bestCandidate: AnikotoCandidate | null = null
  for (const q of queries) {
    const candidates = await searchAnikoto(q, context.signal)
    if (!candidates.length) continue
    const matched = findBestMatch(candidates, context, {
      extractors: {
        getTitle: (c: AnikotoCandidate) => c.title,
        getEpCount: (c: AnikotoCandidate) => (audio === 'dub' ? c.dubCount : c.subCount) ?? c.subCount,
      },
    })
    if (matched.match) {
      bestCandidate = matched.match
      break
    }
  }

  if (!bestCandidate) throw new Error('No confident match on Anikoto')

  const embedUrl = await resolveEpisodeEmbedUrl(bestCandidate, epNum, audio, context.signal)
  if (!embedUrl) throw new Error(`Episode ${epNum} (${audio}) unavailable on Anikoto`)

  const embedFallback: ProviderStreamSource = {
    url: embedUrl,
    embedUrl,
    type: 'embed',
    isM3U8: false,
    headers: { Referer: `${ANIKOTO_WEB_BASE}/` },
    subtitleTracks: [],
    audioKind: audio,
    provider: 'anikoto-embed',
    tier: 2,
  }

  // Extract direct HLS + subtitles from MegaPlay (primary node + bcdn fallback)
  let hlsSource: ProviderStreamSource | null = null
  const baseEmbed = embedUrl.split('?')[0]
  for (const variantUrl of [embedUrl, `${baseEmbed}?s=bcdn`]) {
    hlsSource = await extractMegaPlayFromEmbedUrl({
      embedUrl: variantUrl,
      referer: `${ANIKOTO_WEB_BASE}/`,
      audioKind: audio,
      providerName: name,
      providerTier: tier,
      signal: context.signal,
    }).catch(() => null)
    if (hlsSource) break
  }

  return hlsSource ? [hlsSource, embedFallback] : [embedFallback]
}
