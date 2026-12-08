import { NextRequest, NextResponse } from 'next/server'
import { getNextEpisodeForId } from '@/lib/streaming/airing'
import { isPositiveIntString } from '@/lib/streaming/ssrf-guard'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ anilistId: string }> }
) {
  const { anilistId } = await context.params
  if (!isPositiveIntString(anilistId)) {
    return NextResponse.json({ error: 'Invalid anime ID parameter' }, { status: 400 })
  }
  const result = await getNextEpisodeForId(anilistId)
  return NextResponse.json(result, {
    headers: { 'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=1800' },
  })
}
