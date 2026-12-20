import { NextResponse, type NextRequest } from 'next/server'
import { quickSearch } from '@/lib/anilist'
import { displayTitle, formatLabel, scoreLabel } from '@/lib/format'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'

export async function GET(req: NextRequest) {
  const ip = getClientIp(req)
  const rl = checkRateLimit(`search:${ip}`, { max: 60, windowMs: 60 * 1000 })
  if (!rl.allowed) {
    return NextResponse.json(
      { anime: [], characters: [], studios: [], error: 'Too many search requests. Slow down.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
    )
  }
  const q = req.nextUrl.searchParams.get('q')?.trim().slice(0, 80) ?? ''
  if (q.length < 2) return NextResponse.json({ anime: [], characters: [], studios: [] })
  try {
    const data = await quickSearch(q)
    const anime = data.media.map((m) => ({
      id: m.id,
      kind: 'anime' as const,
      title: displayTitle(m.title),
      native: m.title.native,
      cover: m.coverImage.large,
      color: m.coverImage.color,
      meta: [formatLabel(m.format), m.seasonYear, scoreLabel(m.averageScore) && `${scoreLabel(m.averageScore)} score`]
        .filter(Boolean)
        .join(' · '),
      href: `/anime/${m.id}`,
    }))

    const characters = data.characters
      .filter((c) => c.name.full)
      .map((c) => {
        const show = c.media.nodes[0]
        return {
          id: c.id,
          kind: 'character' as const,
          title: c.name.full!,
          native: c.name.native,
          cover: c.image.medium,
          color: null,
          meta: show ? displayTitle(show.title) : 'Character',
          href: show ? `/anime/${show.id}` : `/browse?q=${encodeURIComponent(c.name.full!)}`,
        }
      })

    const studios = data.studios
      .filter((s) => s.media.nodes.length > 0)
      .map((s) => {
        const show = s.media.nodes[0]
        return {
          id: s.id,
          kind: 'studio' as const,
          title: s.name,
          native: null,
          cover: show?.coverImage.medium ?? null,
          color: show?.coverImage.color ?? null,
          meta: show ? `Known for ${displayTitle(show.title)}` : 'Studio',
          href: `/browse?q=${encodeURIComponent(s.name)}`,
        }
      })

    return NextResponse.json({ anime, characters, studios })
  } catch {
    return NextResponse.json(
      { anime: [], characters: [], studios: [], error: 'Search is unavailable right now.' },
      { status: 502 },
    )
  }
}
