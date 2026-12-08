import { DEFAULT_UA, providerFetch } from './http'
import { findBestMatch, type ProviderContext } from './match'
import type { ProviderStreamSource, RawSubtitleTrack } from './zokoanime'

export const name = 'anizone'
export const tier = 1

const ANIZONE_ORIGIN = 'https://anizone.to'
const SESSION_TTL_MS = 4 * 60 * 1000

interface AnizoneSession {
  csrf: string
  snapshot: string
  cookie: string
  ts: number
}

interface AnizoneSearchItem {
  slug?: string
  main_title?: string
  title_list?: Record<string, string>
  type?: string
}

let cachedSession: AnizoneSession | null = null

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

function decodeJsString(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (ch !== '\\') {
      out += ch
      continue
    }
    const next = raw[i + 1]
    if (!next) break
    if (next === 'u') {
      const hex = raw.slice(i + 2, i + 6)
      if (/^[0-9a-fA-F]{4}$/.test(hex)) {
        out += String.fromCharCode(parseInt(hex, 16))
        i += 5
        continue
      }
    }
    if (next === 'n') out += '\n'
    else if (next === 'r') out += '\r'
    else if (next === 't') out += '\t'
    else out += next
    i += 1
  }
  return out
}

async function getLivewireSession(signal?: AbortSignal, forceRefresh = false): Promise<AnizoneSession> {
  if (!forceRefresh && cachedSession && Date.now() - cachedSession.ts < SESSION_TTL_MS) {
    return cachedSession
  }

  const res = await providerFetch(`${ANIZONE_ORIGIN}/anime`, {
    headers: { 'User-Agent': DEFAULT_UA, Referer: `${ANIZONE_ORIGIN}/` },
    timeoutMs: 7000,
    signal,
  })
  if (!res.ok) throw new Error(`AniZone index HTTP ${res.status}`)

  const html = await res.text()
  const csrf = html.match(/name="csrf-token" content="([^"]+)"/)?.[1]
  const snapRaw = html.match(
    /wire:snapshot="(\{&quot;data&quot;:\{&quot;title&quot;:&quot;Anime Index&quot;[\s\S]*?\})" wire:effects/
  )?.[1]
  if (!csrf || !snapRaw) throw new Error('AniZone Livewire session missing')

  const cookie = res.setCookies.map((c) => c.split(';')[0]?.trim()).filter(Boolean).join('; ')
  cachedSession = { csrf, snapshot: decodeHtmlEntities(snapRaw), cookie, ts: Date.now() }
  return cachedSession
}

async function searchAnizone(query: string, signal?: AbortSignal): Promise<AnizoneSearchItem[]> {
  for (const refresh of [false, true]) {
    const sess = await getLivewireSession(signal, refresh)
    const res = await providerFetch(`${ANIZONE_ORIGIN}/livewire/update`, {
      method: 'POST',
      headers: {
        'User-Agent': DEFAULT_UA,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Livewire': 'true',
        'X-CSRF-TOKEN': sess.csrf,
        Referer: `${ANIZONE_ORIGIN}/anime`,
        Origin: ANIZONE_ORIGIN,
        ...(sess.cookie ? { Cookie: sess.cookie } : {}),
      },
      body: JSON.stringify({
        _token: sess.csrf,
        components: [{ snapshot: sess.snapshot, updates: { search: query }, calls: [] }],
      }),
      timeoutMs: 7000,
      signal,
    })

    if (!res.ok) {
      cachedSession = null
      continue
    }

    const payload = await res.json<{ components?: Array<{ effects?: { html?: string } }> }>()
    const html = payload?.components?.[0]?.effects?.html || ''
    const itemsArg = html.match(/items:\s*JSON\.parse\((['"])((?:\\.|[^\\])*?)\1\)/)?.[2]
    if (!itemsArg) return []
    const parsed = JSON.parse(decodeJsString(itemsArg))
    return Array.isArray(parsed) ? parsed : []
  }
  return []
}

export async function resolve(context: ProviderContext): Promise<ProviderStreamSource[]> {
  // AniZone carries original subbed streams and lacks reliable sub/dub query filtering
  if (context.audioKind === 'dub') {
    throw new Error('AniZone skipped for explicit dub request')
  }

  const epNum = parseInt(String(context.episodeNumber ?? '1'), 10)
  if (!Number.isInteger(epNum) || epNum <= 0) throw new Error('Valid episode required for AniZone')

  const queryTitle =
    context.titles?.romaji ||
    context.titles?.english ||
    context.romajiTitle ||
    context.englishTitle ||
    context.title
  if (!queryTitle) throw new Error('Title required for AniZone')

  const items = await searchAnizone(queryTitle, context.signal)
  if (items.length === 0) throw new Error('No AniZone search results')

  const matchRes = findBestMatch(
    items.map((item) => ({ ...item, title: item.main_title })),
    context,
    {
      minScore: 55,
      extractors: {
        getTitle: (r) => r.main_title || r.title_list?.en || r.slug || '',
        getFormat: (r) => r.type ?? null,
      },
    }
  )

  const slug = matchRes.match?.slug
  if (!slug) throw new Error(matchRes.reason || 'No confident AniZone match')

  const epRes = await providerFetch(`${ANIZONE_ORIGIN}/anime/${slug}/${epNum}`, {
    headers: { 'User-Agent': DEFAULT_UA, Referer: `${ANIZONE_ORIGIN}/` },
    timeoutMs: 7000,
    signal: context.signal,
  })
  if (!epRes.ok) throw new Error(`AniZone episode HTTP ${epRes.status}`)

  const epHtml = await epRes.text()
  const vidArg = epHtml.match(/vidstackPlayer\(JSON\.parse\((['"])((?:\\.|[^\\])*?)\1\)\)/)?.[2]
  if (!vidArg) throw new Error('AniZone vidstack player payload not found')

  const config = JSON.parse(decodeJsString(vidArg)) as {
    src?: string
    subtitles?: Array<{ title?: string; language?: string; file?: string }>
  }
  if (!config?.src) throw new Error('AniZone stream src missing')

  const subtitleTracks: RawSubtitleTrack[] = []
  const seen = new Set<string>()
  for (const sub of config.subtitles || []) {
    const file = (sub.file || '').trim()
    if (!file.startsWith('http') || seen.has(file)) continue
    seen.add(file)
    subtitleTracks.push({
      lang: (sub.title || sub.language || 'English').trim(),
      url: file,
    })
  }

  const isHls = config.src.includes('.m3u8')
  return [
    {
      url: config.src,
      type: isHls ? 'hls' : 'mp4',
      isM3U8: isHls,
      headers: { 'User-Agent': DEFAULT_UA, Referer: `${ANIZONE_ORIGIN}/` },
      subtitleTracks,
      audioKind: 'sub',
      provider: name,
      tier,
    },
  ]
}
