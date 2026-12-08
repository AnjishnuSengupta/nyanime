import { DEFAULT_UA, providerFetch } from './http'
import type { ProviderContext } from './match'
import type { ProviderStreamSource } from './zokoanime'

export const name = 'torrent'
export const tier = 3

const TORRENT_BACKEND_URL = (
  process.env.TORRENT_BACKEND_URL || 'https://backend.nyanime.qzz.io'
).replace(/\/+$/, '')

const TORRENT_TRACKERS = [
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.btorrent.xyz',
  'wss://tracker.webtorrent.dev',
  'https://tr.nyacat.pw:443/announce',
  'http://nyaa.tracker.wf:7777/announce',
  'http://open.acgnxtracker.com/announce',
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://tracker.theoks.net:6969/announce',
  'udp://tracker.srv00.com:6969/announce',
  'udp://tracker.qu.ax:6969/announce',
  'udp://tracker.dler.org:6969/announce',
]

const PREFERRED_GROUPS = ['subsplease', 'erai-raws', 'judas', 'horriblesubs', 'varyg', 'toonsHub']

interface TorrentCandidate {
  infoHash: string
  title: string
  seeders: number
  sizeMb: number
  isDualAudio?: boolean
  torrentUrl?: string
}

interface AniZipMappingsResponse {
  mappings?: { kitsu_id?: number; imdb_id?: string; mal_id?: number }
}

interface TorrentioResponse {
  streams?: Array<{ name?: string; title?: string; infoHash?: string; fileIdx?: number }>
}

interface SeaDexResponse {
  items?: Array<{
    expand?: {
      trs?: Array<{
        infoHash?: string
        dualAudio?: boolean
        releaseGroup?: string
        url?: string
        files?: Array<{ name?: string; length?: number }>
      }>
    }
  }>
}

interface AnimeToshoEntry {
  title?: string
  seeders?: number
  magnet_uri?: string
  torrent_url?: string
  total_size?: number
}

const aniZipMappingCache = new Map<number, { kitsuId: number | null; imdbId: string | null; ts: number }>()

async function getExternalIds(anilistId: number, signal?: AbortSignal) {
  const cached = aniZipMappingCache.get(anilistId)
  if (cached && Date.now() - cached.ts < 60 * 60 * 1000) return cached

  try {
    const res = await providerFetch(`https://api.ani.zip/mappings?anilist_id=${anilistId}`, {
      headers: { 'User-Agent': DEFAULT_UA, Accept: 'application/json' },
      timeoutMs: 6000,
      signal,
    })
    if (!res.ok) return { kitsuId: null, imdbId: null, ts: Date.now() }
    const data = await res.json<AniZipMappingsResponse>()
    const mapped = {
      kitsuId: data.mappings?.kitsu_id ?? null,
      imdbId: data.mappings?.imdb_id ?? null,
      ts: Date.now(),
    }
    aniZipMappingCache.set(anilistId, mapped)
    return mapped
  } catch {
    return { kitsuId: null, imdbId: null, ts: Date.now() }
  }
}

function parseSizeToMb(text: string): number {
  const m = text.match(/([\d.]+)\s*(GB|GiB|MB|MiB)/i)
  if (!m) return 450
  const val = parseFloat(m[1])
  return /g/i.test(m[2]) ? val * 1024 : val
}

function enrichMagnet(infoHash: string, title: string): string {
  let magnet = `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(title)}`
  for (const tr of TORRENT_TRACKERS) {
    magnet += `&tr=${encodeURIComponent(tr)}`
  }
  return magnet
}

function scoreTorrentCandidate(cand: TorrentCandidate, audio: 'sub' | 'dub', isMovie: boolean): number {
  const lower = cand.title.toLowerCase()

  // Render FFmpeg server lacks fast hardware HEVC/AV1 decoding; strongly favor H.264/AVC sources
  const codecPenalty = /\b(hevc|x265|h\.?265|av1|10bit)\b/i.test(lower) ? -400 : 60

  const hasDubTag = /\b(dub|dubbed|dual[-.\s]?audio|multi[-.\s]?audio)\b/i.test(lower) || Boolean(cand.isDualAudio)
  let audioScore = 0
  if (audio === 'dub') {
    audioScore = hasDubTag ? 120 : -80
  } else {
    audioScore = /\bdubbed\b/i.test(lower) && !hasDubTag ? -60 : 20
  }

  const seederScore =
    cand.seeders === 0 ? -300 : Math.min(60, Math.log2(cand.seeders + 1) * 10)

  let sizeScore = 0
  if (!isMovie && cand.sizeMb > 3072) {
    sizeScore = -30
  } else if (cand.sizeMb <= 550) {
    sizeScore = 40
  } else if (cand.sizeMb <= 950) {
    sizeScore = 40 - ((cand.sizeMb - 550) / 400) * 25
  } else {
    sizeScore = 5
  }

  const groupBonus = PREFERRED_GROUPS.some((g) => lower.includes(g.toLowerCase())) ? 15 : 0
  return codecPenalty + audioScore + seederScore + sizeScore + groupBonus
}

async function queryTorrentio(
  kitsuId: number | null,
  imdbId: string | null,
  epNum: number,
  isMovie: boolean,
  signal?: AbortSignal
): Promise<TorrentCandidate[]> {
  const endpoints: string[] = []
  if (kitsuId && !isMovie) {
    endpoints.push(`https://torrentio.strem.fun/providers=nyaasi/stream/series/kitsu:${kitsuId}:${epNum}.json`)
  }
  if (imdbId) {
    endpoints.push(
      isMovie
        ? `https://torrentio.strem.fun/providers=nyaasi/stream/movie/${imdbId}.json`
        : `https://torrentio.strem.fun/providers=nyaasi/stream/series/${imdbId}:1:${epNum}.json`
    )
  }
  if (endpoints.length === 0) return []

  const results: TorrentCandidate[] = []
  for (const endpoint of endpoints) {
    try {
      const res = await providerFetch(endpoint, {
        headers: { 'User-Agent': DEFAULT_UA, Accept: 'application/json' },
        timeoutMs: 6000,
        signal,
      })
      if (!res.ok) continue
      const data = await res.json<TorrentioResponse>()
      for (const st of data.streams || []) {
        if (!st.infoHash || !st.title) continue
        const seedMatch = st.title.match(/👤\s*(\d+)/)
        const sizeMatch = st.title.match(/💾\s*([\d.]+\s*[GM]i?B)/i)
        results.push({
          infoHash: st.infoHash.toLowerCase(),
          title: st.title.split('\n')[0] || st.title,
          seeders: seedMatch ? parseInt(seedMatch[1], 10) : 5,
          sizeMb: sizeMatch ? parseSizeToMb(sizeMatch[1]) : 450,
          isDualAudio: /dual|multi-audio|dubbed/i.test(`${st.name || ''} ${st.title}`),
        })
      }
      if (results.length > 0) break
    } catch {
      continue
    }
  }
  return results
}

async function querySeaDex(anilistId: number, signal?: AbortSignal): Promise<TorrentCandidate[]> {
  try {
    const res = await providerFetch(
      `https://releases.moe/api/collections/entries/records?perPage=2&filter=(alID=${anilistId})&expand=trs`,
      {
        headers: { 'User-Agent': DEFAULT_UA, Accept: 'application/json' },
        timeoutMs: 4000,
        signal,
      }
    )
    if (!res.ok) return []
    const data = await res.json<SeaDexResponse>()
    const out: TorrentCandidate[] = []
    for (const entry of data.items || []) {
      for (const tr of entry.expand?.trs || []) {
        if (!tr.infoHash) continue
        const totalBytes = (tr.files || []).reduce((acc, f) => acc + (f.length || 0), 0)
        const avgEpMb = tr.files?.length ? totalBytes / tr.files.length / (1024 * 1024) : 450
        out.push({
          infoHash: tr.infoHash.toLowerCase(),
          title: tr.files?.[0]?.name || `${tr.releaseGroup || 'SeaDex'} Release`,
          seeders: 15,
          sizeMb: avgEpMb || 450,
          isDualAudio: Boolean(tr.dualAudio),
        })
      }
    }
    return out
  } catch {
    return []
  }
}

async function queryAnimeTosho(
  title: string,
  epNum: number,
  audio: 'sub' | 'dub',
  isMovie: boolean,
  signal?: AbortSignal
): Promise<TorrentCandidate[]> {
  if (!title) return []
  const cleaned = title.replace(/[.:\-!]/g, ' ').replace(/\s+/g, ' ').trim()
  const ep3 = String(epNum).padStart(3, '0')
  const q = isMovie ? `${cleaned} 1080p` : audio === 'dub' ? `${cleaned} ${ep3} dub` : `${cleaned} ${ep3} 1080p`
  try {
    const res = await providerFetch(`https://feed.animetosho.org/json?q=${encodeURIComponent(q)}`, {
      headers: { 'User-Agent': DEFAULT_UA, Accept: 'application/json' },
      timeoutMs: 3500,
      signal,
    })
    if (!res.ok) return []
    const items = await res.json<AnimeToshoEntry[]>()
    if (!Array.isArray(items)) return []

    const out: TorrentCandidate[] = []
    for (const item of items.slice(0, 12)) {
      const hash = item.magnet_uri?.match(/btih:([a-zA-Z0-9]{32,40})/i)?.[1]
      if (!hash || !item.title) continue
      const lower = item.title.toLowerCase()
      if (!isMovie && (lower.includes('~') || /\b(batch|complete)\b/i.test(lower))) continue
      if (!isMovie && !new RegExp(`(\\D|^)0*${epNum}(\\D|$)`).test(lower)) continue
      out.push({
        infoHash: hash.toLowerCase(),
        title: item.title,
        seeders: item.seeders || 0,
        sizeMb: (item.total_size || 450 * 1024 * 1024) / (1024 * 1024),
        torrentUrl: item.torrent_url,
      })
    }
    return out
  } catch {
    return []
  }
}

export async function resolve(context: ProviderContext): Promise<ProviderStreamSource[]> {
  const anilistId = parseInt(String(context.anilistId ?? ''), 10)
  const epNum = parseInt(String(context.episodeNumber ?? '1'), 10) || 1
  const audio = context.audioKind === 'dub' ? 'dub' : 'sub'
  const isMovie = Boolean(context.isMovie) || context.format === 'MOVIE'
  const searchTitle =
    context.titles?.english || context.titles?.romaji || context.englishTitle || context.romajiTitle || ''

  const [torrentioCands, seadexCands] = await Promise.all([
    Number.isInteger(anilistId) && anilistId > 0
      ? getExternalIds(anilistId, context.signal).then((ids) =>
          queryTorrentio(ids.kitsuId, ids.imdbId, epNum, isMovie, context.signal)
        )
      : Promise.resolve([] as TorrentCandidate[]),
    Number.isInteger(anilistId) && anilistId > 0
      ? querySeaDex(anilistId, context.signal)
      : Promise.resolve([] as TorrentCandidate[]),
  ])

  const toshoCands =
    torrentioCands.length === 0 && seadexCands.length === 0
      ? await queryAnimeTosho(searchTitle, epNum, audio, isMovie, context.signal)
      : []

  const combined = new Map<string, TorrentCandidate>()
  for (const c of [...torrentioCands, ...toshoCands, ...seadexCands]) {
    if (!c.infoHash || combined.has(c.infoHash)) continue
    combined.set(c.infoHash, c)
  }

  const all = [...combined.values()]
  if (all.length === 0) {
    throw new Error('No torrent sources found for episode')
  }

  all.sort((a, b) => scoreTorrentCandidate(b, audio, isMovie) - scoreTorrentCandidate(a, audio, isMovie))
  const best = all[0]

  const enrichedMagnet = enrichMagnet(best.infoHash, best.title)
  let streamUrl = `${TORRENT_BACKEND_URL}/api/torrent-stream?magnet=${encodeURIComponent(enrichedMagnet)}&transcode=true&episode=${epNum}`
  if (best.torrentUrl) {
    streamUrl += `&torrentFile=${encodeURIComponent(best.torrentUrl)}`
  }

  return [
    {
      url: streamUrl,
      type: 'torrent',
      isM3U8: false,
      headers: {},
      subtitleTracks: [],
      audioKind: audio,
      provider: name,
      providerName: name,
      quality: name,
      tier,
      score: 1,
    },
  ]
}
