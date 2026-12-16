'use client'

import { useEffect, useState } from 'react'
import useSWR from 'swr'
import { Star } from 'lucide-react'
import { fetchPool } from '@/lib/cloud-pool'
import { cn } from '@/lib/utils'

const GITHUB_REPO_URL = 'https://github.com/AnjishnuSengupta/nyanime'
const GITHUB_API_URL = 'https://api.github.com/repos/AnjishnuSengupta/nyanime'
const STORAGE_KEY = 'nyanime:github-stars:v1'
const STARS_FRESH_MS = 15 * 60_000

interface CachedStars {
  count: number
  updatedAt: number
}

function readCachedStars(): CachedStars | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<CachedStars>
    if (typeof parsed.count === 'number' && Number.isFinite(parsed.count) && parsed.count >= 0) {
      return { count: parsed.count, updatedAt: Number(parsed.updatedAt) || 0 }
    }
  } catch {
    // Ignore storage errors
  }
  return null
}

function writeCachedStars(count: number): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ count, updatedAt: Date.now() }))
  } catch {
    // Ignore quota/private mode errors
  }
}

async function fetchStars(): Promise<number | null> {
  const cached = readCachedStars()
  if (cached && Date.now() - cached.updatedAt < STARS_FRESH_MS) {
    return cached.count
  }

  // Query GitHub public API directly from the client to avoid consuming Cloudflare/Vercel server requests
  try {
    const ghRes = await fetch(GITHUB_API_URL, { headers: { Accept: 'application/vnd.github+json' } })
    if (ghRes.ok) {
      const gh = (await ghRes.json()) as { stargazers_count?: unknown }
      if (typeof gh.stargazers_count === 'number' && Number.isFinite(gh.stargazers_count)) {
        writeCachedStars(gh.stargazers_count)
        return gh.stargazers_count
      }
    }
  } catch {
    // Fall back to Vercel /api/github-stars below
  }

  try {
    const res = await fetchPool('/api/github-stars', { kind: 'next-only' })
    if (!res.ok) return cached?.count ?? null
    const data = (await res.json()) as { stars?: unknown }
    if (typeof data.stars === 'number' && Number.isFinite(data.stars) && data.stars >= 0) {
      writeCachedStars(data.stars)
      return data.stars
    }
  } catch {
    // Keep cached fallback cleanly
  }
  return cached?.count ?? null
}

function formatStarCount(count: number): string {
  if (count >= 1000) {
    const compact = (count / 1000).toFixed(count >= 10000 ? 0 : 1)
    return `${compact.replace(/\.0$/, '')}k`
  }
  return String(count)
}

export function GitHubStarButton({ className }: { className?: string }) {
  const [cachedCount, setCachedCount] = useState<number | null>(null)

  useEffect(() => {
    setCachedCount(readCachedStars()?.count ?? null)
  }, [])

  const { data: liveCount } = useSWR<number | null>('github-stars-direct', fetchStars, {
    dedupingInterval: STARS_FRESH_MS,
    refreshInterval: 0,
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  })

  const stars = typeof liveCount === 'number' ? liveCount : cachedCount
  const displayCount = typeof stars === 'number' ? formatStarCount(stars) : null
  const ariaLabel =
    typeof stars === 'number'
      ? `Star NyAnime on GitHub (${stars} stars)`
      : 'Star NyAnime on GitHub'

  return (
    <a
      href={GITHUB_REPO_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={ariaLabel}
      title={ariaLabel}
      className={cn(
        'press group inline-flex h-8 sm:h-9 shrink-0 items-center gap-1.5 sm:gap-2 rounded-md border border-rule bg-ink-1/80 px-2 sm:px-2.5 text-sm text-paper transition-colors hover:border-blueline/75 hover:bg-ink-1',
        className,
      )}
    >
      <svg
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
        className="size-3.5 sm:size-4 text-graphite transition-colors group-hover:text-paper"
      >
        <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
      </svg>

      <span className="h-3 sm:h-3.5 w-px bg-rule" aria-hidden="true" />

      <span className="inline-flex items-center gap-1">
        <Star
          aria-hidden="true"
          className="size-3 sm:size-3.5 text-blueline transition-transform duration-200 group-hover:fill-blueline/25 motion-safe:group-hover:scale-110 motion-safe:group-hover:-rotate-12"
        />
        <span className="min-w-[1.2ch] text-center font-condensed text-xs sm:text-sm font-semibold leading-none text-paper tabular">
          {displayCount ?? 'Star'}
        </span>
      </span>
    </a>
  )
}
