import { DEFAULT_UA, providerFetch } from './http'
import type { ProviderContext } from './match'
import type { ProviderStreamSource, RawSubtitleTrack } from './zokoanime'

export const name = 'megaplay'
export const tier = 1

const MEGAPLAY_BASE = 'https://megaplay.buzz'
const ENC_KEY_STR = 'i?LMTAx0Q6,:}50U'
const ENC_IV_STR = "W0;27ToaUpl_P%'c"

interface MegaPlayGetSourcesResponse {
  sources?: { file?: string } | Array<{ file?: string }>
  enc?: string
  tracks?: Array<{ file?: string; label?: string; kind?: string }>
  intro?: { start?: number; end?: number } | null
  outro?: { start?: number; end?: number } | null
}

/**
 * Decrypt MegaPlay `enc` payload (AES-256-CBC with 16-byte ASCII key zero-padded to 32 bytes).
 * Runs natively on both Node.js 20+ and Cloudflare Workers via SubtleCrypto.
 */
export async function decryptMegaplayEnc(enc: string): Promise<string | null> {
  try {
    let b64 = enc.replace(/-/g, '+').replace(/_/g, '/')
    while (b64.length % 4) b64 += '='

    const bin = atob(b64)
    const cipherBytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) cipherBytes[i] = bin.charCodeAt(i)

    const encUtf8 = new TextEncoder()
    const keyBytes = new Uint8Array(32)
    keyBytes.set(encUtf8.encode(ENC_KEY_STR).subarray(0, 32))
    const ivBytes = encUtf8.encode(ENC_IV_STR).subarray(0, 16)

    const cryptoKey = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-CBC' }, false, ['decrypt'])
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: ivBytes }, cryptoKey, cipherBytes)
    const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as { file?: string } | Array<{ file?: string }>
    return Array.isArray(parsed) ? parsed[0]?.file ?? null : parsed?.file ?? null
  } catch {
    return null
  }
}

function parseSkipRange(raw?: { start?: number; end?: number } | null): { start: number; end: number } | null {
  if (!raw || typeof raw.start !== 'number' || typeof raw.end !== 'number') return null
  if (!Number.isFinite(raw.start) || !Number.isFinite(raw.end) || raw.end <= raw.start + 5) return null
  return { start: Math.max(0, raw.start), end: raw.end }
}

export async function extractMegaPlayFromEmbedUrl({
  embedUrl,
  referer,
  audioKind,
  providerName,
  providerTier,
  signal,
  timeoutMs = 5000,
  skipData,
}: {
  embedUrl: string
  referer: string
  audioKind: 'sub' | 'dub'
  providerName: string
  providerTier: number
  signal?: AbortSignal
  timeoutMs?: number
  skipData?: { intro?: [number, number] | number[]; outro?: [number, number] | number[] } | null
}): Promise<ProviderStreamSource | null> {
  const parsedUrl = new URL(embedUrl)
  const host = parsedUrl.host

  const htmlRes = await providerFetch(embedUrl, {
    headers: {
      'User-Agent': DEFAULT_UA,
      Referer: referer,
    },
    timeoutMs,
    signal,
  })
  if (!htmlRes.ok) return null
  const html = await htmlRes.text()

  const fileMatch = html.match(/File\s+(\d+)/)
  if (!fileMatch) return null
  const fileId = fileMatch[1]

  const htmlTypeMatch =
    html.match(/type:\s*['"]([a-zA-Z0-9_-]+)['"]/i) ||
    html.match(/data-type=['"]([a-zA-Z0-9_-]+)['"]/i)
  const urlTypeMatch = embedUrl.match(/\/(sub|dub|hsub|raw)(?:[?#]|$)/i)
  const resolvedType = htmlTypeMatch?.[1] || audioKind || urlTypeMatch?.[1]
  const sParam = parsedUrl.searchParams.get('s')

  const qs = `id=${encodeURIComponent(fileId)}${sParam ? `&s=${encodeURIComponent(sParam)}` : ''}${resolvedType ? `&type=${encodeURIComponent(resolvedType)}` : ''}`
  const sourcesRes = await providerFetch(`https://${host}/stream/getSources?${qs}`, {
    headers: {
      'User-Agent': DEFAULT_UA,
      Accept: 'application/json',
      Referer: embedUrl,
      'X-Requested-With': 'XMLHttpRequest',
    },
    timeoutMs,
    signal,
  })
  if (!sourcesRes.ok) return null

  const data = (await sourcesRes.json()) as MegaPlayGetSourcesResponse
  let m3u8Url = Array.isArray(data.sources) ? data.sources[0]?.file : data.sources?.file
  if (!m3u8Url && data.enc) {
    m3u8Url = (await decryptMegaplayEnc(data.enc)) ?? undefined
  }
  if (!m3u8Url || !/^https?:\/\//i.test(m3u8Url)) return null

  const toSkipTuple = (raw?: { start?: number; end?: number } | number[] | null) => {
    if (Array.isArray(raw) && raw.length >= 2) {
      return parseSkipRange({ start: Number(raw[0]), end: Number(raw[1]) })
    }
    if (raw && !Array.isArray(raw)) return parseSkipRange(raw)
    return null
  }

  const subtitleTracks: RawSubtitleTrack[] = []
  const seenSub = new Set<string>()
  for (const t of data.tracks || []) {
    const subUrl = (t.file || '').trim()
    const lang = (t.label || 'English').trim()
    if (!subUrl || t.kind === 'thumbnails' || lang.toLowerCase() === 'thumbnails') continue
    if (!seenSub.has(subUrl)) {
      seenSub.add(subUrl)
      subtitleTracks.push({ lang, url: subUrl })
    }
  }

  return {
    url: m3u8Url,
    type: m3u8Url.includes('.mp4') && !m3u8Url.includes('.m3u8') ? 'mp4' : 'hls',
    isM3U8: !m3u8Url.includes('.mp4') || m3u8Url.includes('.m3u8'),
    headers: {
      'User-Agent': DEFAULT_UA,
      Referer: `https://${host}/`,
    },
    subtitleTracks,
    intro: toSkipTuple(data.intro) ?? toSkipTuple(skipData?.intro),
    outro: toSkipTuple(data.outro) ?? toSkipTuple(skipData?.outro),
    audioKind,
    provider: providerName,
    tier: providerTier,
  }
}

export async function resolve(context: ProviderContext): Promise<ProviderStreamSource[]> {
  const anilistId = parseInt(String(context.anilistId ?? ''), 10)
  const epNum = parseInt(String(context.episodeNumber ?? '1'), 10)
  if (!Number.isInteger(anilistId) || anilistId <= 0) {
    throw new Error('AniList ID required for MegaPlay')
  }
  if (!Number.isInteger(epNum) || epNum <= 0) {
    throw new Error('Valid episode number required for MegaPlay')
  }

  const audio = context.audioKind === 'dub' ? 'dub' : 'sub'
  const embedUrl = `${MEGAPLAY_BASE}/stream/ani/${anilistId}/${epNum}/${audio}`
  const extracted = await extractMegaPlayFromEmbedUrl({
    embedUrl,
    referer: `${MEGAPLAY_BASE}/`,
    audioKind: audio,
    providerName: name,
    providerTier: tier,
    signal: context.signal,
  })
  if (!extracted) {
    throw new Error(`No ${audio} stream on MegaPlay for AniList ${anilistId} ep ${epNum}`)
  }

  return [extracted]
}
