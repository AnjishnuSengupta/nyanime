import { NextRequest, NextResponse } from 'next/server'
import { resolveAllProviders, resolveAnimeMetadata } from '@/lib/streaming/providers'
import { isPositiveIntString } from '@/lib/streaming/ssrf-guard'
import { fetchJimakuSubtitles } from '@/lib/streaming/subtitles'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ anilistId: string }> }
) {
  const { anilistId } = await context.params
  if (!isPositiveIntString(anilistId)) {
    return NextResponse.json({ error: 'Invalid anilistId parameter' }, { status: 400 })
  }

  const sp = req.nextUrl.searchParams
  const episode = sp.get('episode')
  const titleEn = sp.get('titleEn') || undefined
  const titleRo = sp.get('titleRo') || undefined
  const audioType = sp.get('audio') === 'dub' ? 'dub' : 'sub'
  const isMovie = sp.get('isMovie') === 'true'
  const malId = sp.get('malId') || undefined
  const totalEpisodes = sp.get('totalEpisodes') || undefined

  const safeEpisode = episode && isPositiveIntString(episode) ? episode : ''
  const epNum = parseInt(safeEpisode || episode || '1', 10) || 1

  try {
    const meta = await resolveAnimeMetadata(anilistId, {
      malId,
      titleEn,
      titleRo,
      episodeCount: totalEpisodes,
      isMovie,
    })

    const subTargetId = meta.anilistId || anilistId
    const [subRes, providerRes] = await Promise.allSettled([
      safeEpisode ? fetchJimakuSubtitles(subTargetId, safeEpisode) : Promise.resolve([]),
      resolveAllProviders({
        ...meta,
        episodeNumber: epNum,
        audioKind: audioType,
        signal: req.signal,
      }),
    ])

    const subtitleTracks = subRes.status === 'fulfilled' ? subRes.value : []
    const sources = providerRes.status === 'fulfilled' && Array.isArray(providerRes.value) ? providerRes.value : []

    const directApiSources = sources.filter((s) => s.type !== 'embed')
    const embedApiSources = sources.filter((s) => s.type === 'embed')

    const uniqueDirectSources = []
    const providerSeen = new Set<string>()
    directApiSources.sort((a, b) => (b.score || 0) - (a.score || 0))
    for (const src of directApiSources) {
      if (!src.providerName || !providerSeen.has(src.providerName)) {
        uniqueDirectSources.push(src)
        if (src.providerName) providerSeen.add(src.providerName)
      }
    }

    uniqueDirectSources.sort(
      (a, b) => (b.score || 0) - (a.score || 0) || (a.latency || 99999) - (b.latency || 99999)
    )

    const orderedSources = [...uniqueDirectSources, ...embedApiSources].map((src, idx) => ({
      ...src,
      quality: `Server ${idx + 1}`,
    }))

    return NextResponse.json({
      sources: orderedSources,
      tracks: subtitleTracks,
    })
  } catch {
    return NextResponse.json({ error: 'Internal playback orchestration error' }, { status: 500 })
  }
}
