import { NextResponse, type NextRequest } from 'next/server'
import { browseAnime, GENRES, SORTS } from '@/lib/anilist'

const SEASON_VALUES = ['WINTER', 'SPRING', 'SUMMER', 'FALL']
const FORMAT_VALUES = ['TV', 'TV_SHORT', 'MOVIE', 'SPECIAL', 'OVA', 'ONA']
const STATUS_VALUES = ['RELEASING', 'FINISHED', 'NOT_YET_RELEASED']

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const q = (sp.get('q') ?? '').slice(0, 80)
  const genres = (sp.get('genre') ?? '').split(',').filter((g) => GENRES.includes(g))
  const year = Number(sp.get('year')) || undefined
  const season = SEASON_VALUES.includes(sp.get('season') ?? '') ? (sp.get('season') ?? undefined) : undefined
  const format = FORMAT_VALUES.includes(sp.get('format') ?? '') ? (sp.get('format') ?? undefined) : undefined
  const status = STATUS_VALUES.includes(sp.get('status') ?? '') ? (sp.get('status') ?? undefined) : undefined
  const scoreRaw = Number(sp.get('score'))
  const scoreMin = Number.isFinite(scoreRaw) && scoreRaw >= 1 && scoreRaw <= 9 ? scoreRaw : undefined
  const sortParam = sp.get('sort') ?? ''
  const sort = sortParam in SORTS ? sortParam : undefined
  const page = Math.max(1, Math.min(200, Number(sp.get('page')) || 1))

  try {
    const data = await browseAnime({ q, genres, year, season, format, status, scoreMin, sort, page })
    return NextResponse.json(data, {
      headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' },
    })
  } catch {
    return NextResponse.json({ media: [], total: 0, hasNextPage: false }, { status: 502 })
  }
}
