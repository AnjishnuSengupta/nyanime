import { NextRequest, NextResponse } from 'next/server'
import { getEpisodesForAnime } from '@/lib/streaming/airing'
import { isPositiveIntString } from '@/lib/streaming/ssrf-guard'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ anilistId: string }> }
) {
  const { anilistId } = await context.params
  if (!isPositiveIntString(anilistId)) {
    return NextResponse.json({ error: 'Invalid anime ID parameter' }, { status: 400 })
  }

  const audioType = req.nextUrl.searchParams.get('audio') === 'dub' ? 'dub' : 'sub'
  const data = await getEpisodesForAnime(anilistId, audioType)
  if (!data) {
    return NextResponse.json({ error: 'Failed to fetch episodes from any provider' }, { status: 502 })
  }
  return NextResponse.json(data, {
    headers: { 'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=1800' },
  })
}
