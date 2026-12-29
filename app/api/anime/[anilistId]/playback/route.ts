import { NextRequest, NextResponse } from 'next/server'
import { IS_WORKERD } from '@/lib/streaming/net'
import {
  resolveAllProviders,
  resolveAnimeMetadata,
  resolveTorrentProvider,
} from '@/lib/streaming/providers'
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

  if (episode !== null && episode.trim() !== '' && !isPositiveIntString(episode.trim())) {
    return NextResponse.json({ error: 'Invalid episode parameter' }, { status: 400 })
  }
  const safeEpisode = episode && isPositiveIntString(episode.trim()) ? episode.trim() : ''
  const epNum = parseInt(safeEpisode || '1', 10) || 1

  try {
    const meta = await resolveAnimeMetadata(anilistId, {
      malId,
      titleEn,
      titleRo,
      episodeCount: totalEpisodes,
      isMovie,
    })

    const wantTorrent = sp.get('torrent') === '1'
    const subTargetId = meta.anilistId || anilistId
    const [subRes, providerRes, torrentRes] = await Promise.allSettled([
      safeEpisode ? fetchJimakuSubtitles(subTargetId, safeEpisode) : Promise.resolve([]),
      resolveAllProviders({
        ...meta,
        episodeNumber: epNum,
        audioKind: audioType,
        signal: req.signal,
      }),
      // On 10ms-capped Cloudflare Workers, defer torrent scraping unless requested or normal sources fail
      !IS_WORKERD || wantTorrent
        ? resolveTorrentProvider({
            ...meta,
            episodeNumber: epNum,
            audioKind: audioType,
            signal: req.signal,
          })
        : Promise.resolve([]),
    ])

    let subtitleTracks = subRes.status === 'fulfilled' ? subRes.value : []
    const sources = providerRes.status === 'fulfilled' && Array.isArray(providerRes.value) ? providerRes.value : []
    let torrentSources =
      torrentRes.status === 'fulfilled' && Array.isArray(torrentRes.value) ? torrentRes.value : []

    const directApiSources = sources.filter(
      (s) =>
        s.type !== 'embed' &&
        s.type !== 'torrent' &&
        !String(s.url || '').includes('megaplay.buzz/stream/mal/')
    )
    const embedApiSources = sources.filter(
      (s) => s.type === 'embed' && !String(s.url || '').includes('megaplay.buzz/stream/mal/')
    )

    const uniqueDirectSources = []
    const seenDirectKeys = new Set<string>()
    directApiSources.sort((a, b) => (b.score || 0) - (a.score || 0))
    for (const src of directApiSources) {
      let urlKey = String(src.url || '')
      try {
        const parsed = new URL(urlKey)
        urlKey = `${parsed.origin}${parsed.pathname}`
      } catch {
        // Keep raw URL string
      }
      const dedupeKey = src.providerName ? `${src.providerName}:${urlKey}` : urlKey
      if (!seenDirectKeys.has(dedupeKey)) {
        uniqueDirectSources.push(src)
        seenDirectKeys.add(dedupeKey)
      }
    }

    if (uniqueDirectSources.length === 0) {
      try {
        const relayRes = await fetch(
          `https://nyanime-5nwv.onrender.com/api/anime/${encodeURIComponent(anilistId)}/playback?${sp.toString()}`,
          { signal: AbortSignal.timeout(7000), cache: 'no-store' }
        )
        if (relayRes.ok) {
          const relayData = (await relayRes.json()) as {
            sources?: Array<(typeof directApiSources)[number]>
            tracks?: typeof subtitleTracks
          }
          const relaySources = Array.isArray(relayData?.sources) ? relayData.sources : []
          for (const raw of relaySources) {
            if (!raw?.url || String(raw.url).includes('megaplay.buzz/stream/mal/')) continue
            let unwrappedUrl = String(raw.url)
            let unwrappedHeaders: Record<string, string> =
              raw.headers && typeof raw.headers === 'object'
                ? (raw.headers as Record<string, string>)
                : {}
            try {
              const parsed = new URL(unwrappedUrl, 'https://nyanime-5nwv.onrender.com')
              if (parsed.pathname === '/stream' && parsed.searchParams.get('url')) {
                unwrappedUrl = parsed.searchParams.get('url')!
                const hParam = parsed.searchParams.get('h')
                if (hParam) {
                  try {
                    const pad = hParam.replace(/-/g, '+').replace(/_/g, '/')
                    const decoded = JSON.parse(atob(pad)) as Record<string, string>
                    if (decoded && typeof decoded === 'object') {
                      unwrappedHeaders = decoded
                    }
                  } catch {}
                }
              }
            } catch {}

            const candidate: (typeof directApiSources)[number] = {
              ...raw,
              url: unwrappedUrl,
              headers: unwrappedHeaders,
            }
            if (candidate.type === 'torrent') continue
            if (candidate.type === 'embed') {
              embedApiSources.push(candidate)
            } else {
              let urlKey = String(candidate.url || '')
              try {
                const parsed = new URL(urlKey)
                urlKey = `${parsed.origin}${parsed.pathname}`
              } catch {
                // Keep raw URL string
              }
              const dedupeKey = candidate.providerName ? `${candidate.providerName}:${urlKey}` : urlKey
              if (!seenDirectKeys.has(dedupeKey)) {
                uniqueDirectSources.push(candidate)
                seenDirectKeys.add(dedupeKey)
              }
            }
          }
          if (subtitleTracks.length === 0 && Array.isArray(relayData?.tracks)) {
            subtitleTracks = relayData.tracks
          }
        }
      } catch {}
    }

    uniqueDirectSources.sort(
      (a, b) => (b.score || 0) - (a.score || 0) || (a.latency || 99999) - (b.latency || 99999)
    )

    const uniqueEmbedSources: typeof embedApiSources = []
    const embedSeen = new Set<string>()
    embedApiSources.sort((a, b) => (b.score || 0) - (a.score || 0))
    for (const emb of embedApiSources) {
      const key = emb.providerName || emb.provider || emb.url
      if (!embedSeen.has(key)) {
        embedSeen.add(key)
        uniqueEmbedSources.push(emb)
      }
    }

    // Only surface sandboxed embed fallbacks when zero direct HLS/MP4 streams exist
    const baseSources = uniqueDirectSources.length > 0 ? uniqueDirectSources : uniqueEmbedSources
    const orderedNormalSources = baseSources.map((src, idx) => ({
      ...src,
      quality: `Server ${idx + 1}`,
    }))

    if (IS_WORKERD && !wantTorrent && orderedNormalSources.length === 0) {
      torrentSources = await resolveTorrentProvider({
        ...meta,
        episodeNumber: epNum,
        audioKind: audioType,
        signal: req.signal,
      }).catch(() => [])
    }

    const normalizedTorrentSources = torrentSources.map((src) => ({
      ...src,
      quality: 'torrent',
      providerName: 'torrent',
    }))

    // Keep torrent strictly separate from Server 1; it enters only after all normal servers fail or when user picks it
    const orderedSources = [...orderedNormalSources, ...normalizedTorrentSources]

    return NextResponse.json(
      {
        sources: orderedSources,
        tracks: subtitleTracks,
      },
      {
        headers:
          orderedSources.length > 0
            ? { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' }
            : { 'Cache-Control': 'no-store' },
      }
    )
  } catch {
    return NextResponse.json({ error: 'Internal playback orchestration error' }, { status: 500 })
  }
}
