import { NextRequest, NextResponse } from 'next/server'
import { getNextEpisodeForId } from '@/lib/streaming/airing'
import { isPositiveIntString } from '@/lib/streaming/ssrf-guard'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const rawIds = String(req.nextUrl.searchParams.get('ids') || '')
  const ids = rawIds
    .split(',')
    .map((s) => s.trim())
    .filter(isPositiveIntString)
    .slice(0, 50)

  if (ids.length === 0) {
    return NextResponse.json([])
  }

  try {
    const results = await Promise.all(ids.map((id) => getNextEpisodeForId(id)))
    return NextResponse.json(results)
  } catch {
    return NextResponse.json({ error: 'Failed to fetch batch next-episode data' }, { status: 500 })
  }
}
