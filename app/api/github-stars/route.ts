import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

const GITHUB_API_URL = 'https://api.github.com/repos/AnjishnuSengupta/nyanime'
const CACHE_TTL_MS = 5 * 60 * 1000

let cachedStars: { stars: number; ts: number } | null = null

export async function GET() {
  if (cachedStars && Date.now() - cachedStars.ts < CACHE_TTL_MS) {
    return NextResponse.json(
      { stars: cachedStars.stars },
      {
        headers: {
          'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=3600',
        },
      }
    )
  }

  try {
    const res = await fetch(GITHUB_API_URL, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'NyAnime/4.0',
      },
      signal: AbortSignal.timeout(4000),
    })

    if (res.ok) {
      const data = (await res.json()) as { stargazers_count?: unknown }
      if (typeof data.stargazers_count === 'number' && Number.isFinite(data.stargazers_count)) {
        cachedStars = { stars: data.stargazers_count, ts: Date.now() }
        return NextResponse.json(
          { stars: data.stargazers_count },
          {
            headers: {
              'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=3600',
            },
          }
        )
      }
    }
  } catch {
    // Fall through to cached value if upstream GitHub API is unreachable
  }

  if (cachedStars) {
    return NextResponse.json(
      { stars: cachedStars.stars },
      { headers: { 'Cache-Control': 'public, max-age=30, s-maxage=60' } }
    )
  }

  return NextResponse.json(
    { stars: null },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  )
}
