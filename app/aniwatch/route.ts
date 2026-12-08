import { NextRequest, NextResponse } from 'next/server'
import { resolveAllProviders, resolveAnimeMetadata } from '@/lib/streaming/providers'
import { providerFetch } from '@/lib/streaming/providers/http'
import { isPositiveIntString } from '@/lib/streaming/ssrf-guard'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams
    const action = sp.get('action')
    if (!action) {
      return NextResponse.json({ error: 'Missing action param' }, { status: 400 })
    }

    const idParam = sp.get('id')
    if ((action === 'info' || action === 'episodes') && !idParam) {
      return NextResponse.json({ error: 'Missing id param for this action' }, { status: 400 })
    }

    if (action === 'home') {
      return NextResponse.json({
        success: true,
        data: {
          spotlightAnimes: [],
          trendingAnimes: [],
          latestEpisodeAnimes: [],
          top10Animes: { today: [], week: [], month: [] },
          provider: 'nyanime-orchestrator',
          providers: ['zokoanime', 'shiro', 'hianime', 'shonen', 'animeheaven', 'vidsrc'],
        },
      })
    }

    if (action === 'search' || action === 'suggestions') {
      const q = String(sp.get('q') || '').trim()
      if (!q) return NextResponse.json({ error: 'Missing q' }, { status: 400 })
      const page = parseInt(sp.get('page') || '1', 10) || 1
      const limit = action === 'suggestions' ? 10 : 25
      const jikanRes = await providerFetch(
        `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(q)}&page=${page}&limit=${limit}`,
        { timeoutMs: 7000 }
      )
      const jikanData = (jikanRes.ok ? await jikanRes.json() : {}) as {
        data?: Array<{
          mal_id?: number
          title_english?: string
          title?: string
          images?: { jpg?: { image_url?: string } }
          type?: string
          episodes?: number
        }>
      }
      const animes = (jikanData?.data || []).map((item) => ({
        id: `jikan::${item?.mal_id}`,
        name: item?.title_english || item?.title || '',
        poster: item?.images?.jpg?.image_url || '',
        type: item?.type || 'TV',
        episodes: { sub: item?.episodes || 0, dub: 0 },
        provider: 'jikan',
      }))
      if (!animes.length) {
        return NextResponse.json({ success: false, error: 'No results found' }, { status: 404 })
      }
      if (action === 'suggestions') {
        return NextResponse.json({
          success: true,
          data: animes.map(({ id, name, poster }) => ({ id, name, poster })),
        })
      }
      return NextResponse.json({
        success: true,
        data: { currentPage: page, totalPages: 1, hasNextPage: false, provider: 'jikan', animes },
      })
    }

    if (action === 'info' || action === 'episodes') {
      const rawId = String(idParam).replace(/^jikan::/, '')
      if (!isPositiveIntString(rawId)) {
        return NextResponse.json({ success: false, error: 'Invalid anime ID' }, { status: 400 })
      }
      const meta = await resolveAnimeMetadata(rawId)
      const count = Math.max(1, meta.episodeCount || 1)
      const episodes = Array.from({ length: count }, (_, idx) => ({
        number: idx + 1,
        title: `Episode ${idx + 1}`,
        episodeId: `${rawId}::ep-${idx + 1}`,
        isFiller: false,
      }))
      if (action === 'episodes') {
        return NextResponse.json({ success: true, data: { totalEpisodes: episodes.length, episodes } })
      }
      return NextResponse.json({
        success: true,
        data: {
          id: String(idParam),
          name: meta.titles?.english || meta.titles?.romaji || '',
          poster: '',
          description: '',
          stats: { type: meta.format || 'TV', status: 'Unknown', episodes: { sub: episodes.length, dub: 0 } },
          genres: [],
          episodes: { sub: episodes, dub: [] },
        },
      })
    }

    if (action === 'servers') {
      const episodeId = String(sp.get('episodeId') || '')
      if (!episodeId) return NextResponse.json({ success: false, error: 'Missing episodeId' }, { status: 400 })
      return NextResponse.json({
        success: true,
        data: {
          episodeId,
          episodeNo: 0,
          sub: [{ serverId: 1, serverName: 'nyanime-orchestrator' }],
          dub: [{ serverId: 1, serverName: 'nyanime-orchestrator' }],
          raw: [],
        },
      })
    }

    if (action === 'sources') {
      const episodeId = String(sp.get('episodeId') || '')
      if (!episodeId) return NextResponse.json({ success: false, error: 'Missing episodeId' }, { status: 400 })
      const category = sp.get('category') === 'dub' ? 'dub' : 'sub'
      const [rawId, epPart] = episodeId.split('::')
      const epNum = parseInt(String(epPart || '1').replace(/^ep-/, ''), 10) || 1
      if (!isPositiveIntString(rawId)) {
        return NextResponse.json({ success: false, error: 'Invalid episodeId' }, { status: 400 })
      }

      const meta = await resolveAnimeMetadata(rawId)
      const sources = await resolveAllProviders({
        ...meta,
        episodeNumber: epNum,
        audioKind: category,
        signal: req.signal,
      })
      if (!sources.length) {
        return NextResponse.json({ success: false, error: 'No streaming sources found' }, { status: 404 })
      }

      return NextResponse.json({
        success: true,
        data: {
          headers: {},
          sources: sources.map((s) => ({ url: s.url, quality: s.quality, isM3U8: Boolean(s.isM3U8) })),
          tracks: sources[0]?.tracks || [],
          subtitles: sources[0]?.tracks || [],
        },
      })
    }

    return NextResponse.json({ success: false, error: `Unknown action: ${action}` }, { status: 400 })
  } catch {
    return NextResponse.json({ success: false, error: 'Aniwatch adapter error' }, { status: 500 })
  }
}
