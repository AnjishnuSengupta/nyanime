/**
 * Subtitle resolution via jimaku.cc API using custom Cloudflare/Google DNS agent.
 */
import { providerFetch } from './providers/http'

export interface SubtitleTrack {
  lang: string
  url: string
}

function detectLang(fileName: string, fileObj: { language?: string }): string {
  const lower = fileName.toLowerCase()
  if (lower.includes('japanese') || lower.includes('_jpn') || lower.includes('[jpn]') || lower.includes('.jpn.'))
    return 'Japanese'
  if (lower.includes('portuguese') || lower.includes('_por') || lower.includes('_br') || lower.includes('[br]'))
    return 'Portuguese'
  if (lower.includes('spanish') || lower.includes('_spa') || lower.includes('_lat') || lower.includes('[es]'))
    return 'Spanish'
  if (lower.includes('french') || lower.includes('_fre') || lower.includes('_fra') || lower.includes('[fr]'))
    return 'French'
  if (lower.includes('german') || lower.includes('_ger') || lower.includes('_deu') || lower.includes('[de]'))
    return 'German'
  if (lower.includes('arabic') || lower.includes('_ara') || lower.includes('[ar]')) return 'Arabic'
  if (lower.includes('italian') || lower.includes('_ita') || lower.includes('[it]')) return 'Italian'
  if (lower.includes('russian') || lower.includes('_rus') || lower.includes('[ru]')) return 'Russian'
  if (lower.includes('chinese') || lower.includes('_chi') || lower.includes('[zh]')) return 'Chinese'
  return fileObj.language || 'English'
}

export async function fetchJimakuSubtitles(
  anilistId: string | number,
  episode: string | number
): Promise<SubtitleTrack[]> {
  const jimakuToken = process.env.JIMAKU_API_TOKEN
  if (!jimakuToken) return []

  const jimakuHeaders = {
    Authorization: jimakuToken,
    'User-Agent': 'nyanime/4.0',
  }

  try {
    const searchRes = await providerFetch(
      `https://jimaku.cc/api/entries/search?anilist_id=${encodeURIComponent(String(anilistId))}`,
      { headers: jimakuHeaders, timeoutMs: 7000 }
    )
    if (!searchRes.ok) return []

    const entries = (await searchRes.json()) as Array<{ id?: number | string }>
    if (!Array.isArray(entries) || entries.length === 0 || entries[0]?.id == null) return []

    const entryId = encodeURIComponent(String(entries[0].id))
    const filesRes = await providerFetch(
      `https://jimaku.cc/api/entries/${entryId}/files?episode=${encodeURIComponent(String(episode))}`,
      { headers: jimakuHeaders, timeoutMs: 7000 }
    )
    if (!filesRes.ok) return []

    const files = (await filesRes.json()) as Array<{ name?: string; url?: string; language?: string }>
    if (!Array.isArray(files)) return []

    const subtitleFiles = files.filter(
      (f): f is { name: string; url: string; language?: string } =>
        Boolean(f?.name && f?.url && (f.name.endsWith('.vtt') || f.name.endsWith('.srt') || f.name.endsWith('.ass')))
    )
    if (subtitleFiles.length === 0) return []

    const englishFiles = subtitleFiles.filter((f) => detectLang(f.name, f) === 'English')
    const otherFiles = subtitleFiles.filter((f) => detectLang(f.name, f) !== 'English')

    const langSeen = new Set<string>()
    const tracks: SubtitleTrack[] = []

    for (const f of [...englishFiles, ...otherFiles]) {
      const lang = detectLang(f.name, f)
      if (langSeen.has(lang) && f.name.endsWith('.srt')) continue
      langSeen.add(lang)
      tracks.push({ lang, url: f.url })
    }
    return tracks
  } catch {
    return []
  }
}
