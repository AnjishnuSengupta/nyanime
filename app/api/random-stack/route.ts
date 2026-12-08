import { NextResponse } from 'next/server'
import { getRandomStack } from '@/lib/anilist'
import { displayTitle } from '@/lib/format'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const stack = await getRandomStack(5)
    return NextResponse.json({
      items: stack.map((m) => ({
        id: m.id,
        title: displayTitle(m.title),
        cover: m.coverImage.extraLarge ?? m.coverImage.large,
        color: m.coverImage.color,
      })),
    })
  } catch {
    return NextResponse.json({ items: [] }, { status: 502 })
  }
}
