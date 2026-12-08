import { NextRequest, NextResponse } from 'next/server'
import { isPositiveIntString } from '@/lib/streaming/ssrf-guard'
import { fetchJimakuSubtitles } from '@/lib/streaming/subtitles'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const anilistId = req.nextUrl.searchParams.get('anilistId')
  const episode = req.nextUrl.searchParams.get('episode')

  if (!anilistId || !episode) {
    return NextResponse.json({ error: 'Missing anilistId or episode' }, { status: 400 })
  }
  if (!isPositiveIntString(anilistId) || !isPositiveIntString(episode)) {
    return NextResponse.json({ error: 'Invalid anilistId or episode parameter' }, { status: 400 })
  }

  const tracks = await fetchJimakuSubtitles(anilistId, episode)
  return NextResponse.json(
    { tracks },
    { headers: tracks.length > 0 ? { 'Cache-Control': 'public, max-age=3600' } : undefined }
  )
}
