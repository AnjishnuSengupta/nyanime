'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { LayoutGroup, motion } from 'motion/react'
import type { Media } from '@/lib/types'
import { browseAnimeClient } from '@/lib/anilist-client'
import { GENRES, SORTS } from '@/lib/catalog-constants'
import { PosterCard, PosterSkeleton } from '@/components/anime/poster-card'

export function BrowseGrid({
  initialMedia,
  initialHasNextPage,
  initialPage,
  queryKey,
}: {
  initialMedia: Media[]
  initialHasNextPage: boolean
  initialPage: number
  queryKey: string
}) {
  const params = useSearchParams()
  const [items, setItems] = useState<Media[]>(initialMedia)
  const [page, setPage] = useState(initialPage)
  const [hasMore, setHasMore] = useState(initialHasNextPage)
  const [loading, setLoading] = useState(false)
  const sentinelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setItems(initialMedia)
    setPage(initialPage)
    setHasMore(initialHasNextPage)
  }, [initialMedia, initialHasNextPage, initialPage, queryKey])

  const loadMore = useCallback(async () => {
    if (loading || !hasMore) return
    setLoading(true)
    try {
      const nextPage = page + 1
      const scoreRaw = Number(params.get('score'))
      const data = await browseAnimeClient({
        q: (params.get('q') ?? '').slice(0, 80) || undefined,
        genres: (params.get('genre') ?? '').split(',').filter((g) => GENRES.includes(g)),
        year: Number(params.get('year')) || undefined,
        season: params.get('season') || undefined,
        format: params.get('format') || undefined,
        status: params.get('status') || undefined,
        scoreMin: Number.isFinite(scoreRaw) && scoreRaw >= 5 && scoreRaw <= 9 ? scoreRaw : undefined,
        sort: (params.get('sort') ?? '') in SORTS ? (params.get('sort') ?? undefined) : undefined,
        page: nextPage,
      })
      const incoming = data.media ?? []
      setItems((prev) => {
        const seen = new Set(prev.map((m) => m.id))
        return [...prev, ...incoming.filter((m) => !seen.has(m.id))]
      })
      setPage((p) => p + 1)
      setHasMore(Boolean(data.hasNextPage))
    } catch {
      // Keep current items cleanly on transient network error
    } finally {
      setLoading(false)
    }
  }, [hasMore, loading, page, params])

  useEffect(() => {
    const el = sentinelRef.current
    if (!el || !hasMore) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) loadMore()
      },
      { rootMargin: '400px 0px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasMore, loadMore])

  return (
    <div className="flex flex-col gap-8">
      <LayoutGroup id="browse-grid">
        <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-5 lg:gap-x-6 2xl:grid-cols-6">
          {items.map((m, i) => (
            <motion.li
              key={m.id}
              layout="position"
              initial={i < 12 ? { opacity: 0, y: 12 } : false}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, delay: Math.min(i, 8) * 0.03, ease: [0.22, 1, 0.36, 1] }}
            >
              <PosterCard media={m} morph priority={i < 4} />
            </motion.li>
          ))}
          {loading
            ? Array.from({ length: 6 }, (_, i) => (
                <li key={`sk-${i}`}>
                  <PosterSkeleton />
                </li>
              ))
            : null}
        </ul>
      </LayoutGroup>

      {hasMore ? (
        <div ref={sentinelRef} className="flex justify-center pt-2">
          <button
            type="button"
            onClick={loadMore}
            disabled={loading}
            className="press flex h-11 items-center rounded-md border border-rule bg-ink-1 px-6 text-sm text-paper hover:border-blueline disabled:opacity-50"
          >
            {loading ? 'Loading more...' : 'Load more'}
          </button>
        </div>
      ) : null}
    </div>
  )
}
