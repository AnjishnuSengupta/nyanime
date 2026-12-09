import { NextRequest, NextResponse } from 'next/server'
import { getAnime } from '@/lib/anilist'

export const dynamic = 'force-dynamic'

interface SkipInterval {
  start: number
  end: number
}

interface AniSkipResultItem {
  skipType?: string
  interval?: {
    startTime?: number
    endTime?: number
  }
}

interface AniSkipApiResponse {
  found?: boolean
  results?: AniSkipResultItem[]
}

async function queryAniSkip(malId: number, episode: number, episodeLength: number): Promise<AniSkipResultItem[]> {
  const lenParam = Number.isFinite(episodeLength) && episodeLength > 60 ? Math.round(episodeLength) : 0
  const url = `https://api.aniskip.com/v2/skip-times/${malId}/${episode}?types=op&types=ed&types=mixed-op&types=mixed-ed&episodeLength=${lenParam}`

  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'NyAnime/2.0',
    },
    signal: AbortSignal.timeout(5000),
  })
  if (!res.ok) return []
  const data = (await res.json()) as AniSkipApiResponse
  if (!data?.found || !Array.isArray(data.results)) return []
  return data.results
}

function pickBestInterval(items: AniSkipResultItem[], primaryType: string, fallbackType: string): SkipInterval | null {
  const pick = (type: string): SkipInterval | null => {
    const match = items.find((item) => item.skipType === type && item.interval)
    if (!match?.interval) return null
    const start = Number(match.interval.startTime)
    const end = Number(match.interval.endTime)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start + 5) return null
    return { start: Math.max(0, start), end }
  }
  return pick(primaryType) ?? pick(fallbackType)
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ anilistId: string }> }
) {
  const { anilistId } = await context.params
  const sp = req.nextUrl.searchParams

  const episode = Math.max(1, Number.parseInt(sp.get('episode') || '1', 10) || 1)
  const rawMalId = Number.parseInt(sp.get('malId') || '0', 10)
  const episodeLength = Number(sp.get('episodeLength') || '0') || 0

  let malId = Number.isFinite(rawMalId) && rawMalId > 0 ? rawMalId : 0
  if (!malId) {
    const numericAnilist = Number.parseInt(anilistId, 10)
    if (Number.isFinite(numericAnilist) && numericAnilist > 0) {
      try {
        const media = await getAnime(numericAnilist)
        if (media?.idMal) malId = media.idMal
      } catch {
        // Ignore AniList resolution errors
      }
    }
  }

  if (!malId) {
    return NextResponse.json(
      { found: false, malId: null, intro: null, outro: null },
      { headers: { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400' } }
    )
  }

  try {
    let items = await queryAniSkip(malId, episode, episodeLength)
    if (items.length === 0 && episodeLength > 0) {
      items = await queryAniSkip(malId, episode, 0)
    }

    const intro = pickBestInterval(items, 'op', 'mixed-op')
    const outro = pickBestInterval(items, 'ed', 'mixed-ed')

    return NextResponse.json(
      {
        found: Boolean(intro || outro),
        malId,
        episode,
        intro,
        outro,
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800',
        },
      }
    )
  } catch {
    return NextResponse.json(
      { found: false, malId, episode, intro: null, outro: null },
      { headers: { 'Cache-Control': 'public, s-maxage=300' } }
    )
  }
}
