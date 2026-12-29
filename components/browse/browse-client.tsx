'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Suspense, useEffect, useMemo, useState } from 'react'
import { browseAnimeClient } from '@/lib/anilist-client'
import { GENRES, SORTS } from '@/lib/catalog-constants'
import type { Media } from '@/lib/types'
import { BrowseFilters } from '@/components/browse/browse-filters'
import { BrowseGrid } from '@/components/browse/browse-grid'
import { PosterSkeleton } from '@/components/anime/poster-card'
import { PegHoles } from '@/components/cel/motifs'
import { PageTransition } from '@/components/shell/page-transition'

const SEASON_VALUES = ['WINTER', 'SPRING', 'SUMMER', 'FALL']
const FORMAT_VALUES = ['TV', 'TV_SHORT', 'MOVIE', 'SPECIAL', 'OVA', 'ONA']
const STATUS_VALUES = ['RELEASING', 'FINISHED', 'NOT_YET_RELEASED']

function BrowseContent() {
  const sp = useSearchParams()
  const parsed = useMemo(() => {
    const q = (sp.get('q') ?? '').slice(0, 80)
    const genres = (sp.get('genre') ?? '').split(',').filter((g) => GENRES.includes(g))
    const year = Number(sp.get('year')) || undefined
    const rawSeason = sp.get('season') ?? ''
    const season = SEASON_VALUES.includes(rawSeason) ? rawSeason : undefined
    const rawFormat = sp.get('format') ?? ''
    const format = FORMAT_VALUES.includes(rawFormat) ? rawFormat : undefined
    const rawStatus = sp.get('status') ?? ''
    const status = STATUS_VALUES.includes(rawStatus) ? rawStatus : undefined
    const scoreRaw = Number(sp.get('score'))
    const scoreMin = Number.isFinite(scoreRaw) && scoreRaw >= 5 && scoreRaw <= 9 ? scoreRaw : undefined
    const rawSort = sp.get('sort') ?? ''
    const sort = rawSort in SORTS ? rawSort : undefined
    const page = Math.max(1, Math.min(200, Number(sp.get('page')) || 1))
    return { q, genres, year, season, format, status, scoreMin, sort, page }
  }, [sp])

  const queryKey = JSON.stringify(parsed)
  const [state, setState] = useState<{
    key: string
    media: Media[]
    total: number
    hasNextPage: boolean
    loading: boolean
    error: boolean
  }>({ key: '', media: [], total: 0, hasNextPage: false, loading: true, error: false })

  useEffect(() => {
    let active = true
    setState((prev) => ({ ...prev, loading: true, error: false }))
    browseAnimeClient(parsed)
      .then((res) => {
        if (!active) return
        setState({
          key: queryKey,
          media: res.media,
          total: res.total,
          hasNextPage: res.hasNextPage,
          loading: false,
          error: false,
        })
      })
      .catch(() => {
        if (!active) return
        setState((prev) => ({ ...prev, loading: false, error: true }))
      })
    return () => {
      active = false
    }
  }, [parsed, queryKey])

  const sortsList = useMemo(() => Object.entries(SORTS).map(([value, s]) => ({ value, label: s.label })), [])

  return (
    <PageTransition>
      <div className="mx-auto flex max-w-[1536px] flex-col gap-6 px-4 pt-24 md:px-8 lg:pt-28">
        <header className="flex flex-col gap-1">
          <p className="font-condensed text-sm uppercase tracking-wide text-graphite">Browse</p>
          <h1 className="font-expanded text-3xl font-extrabold text-balance md:text-5xl">
            {parsed.q ? `Results for "${parsed.q}"` : 'Everything on the table'}
          </h1>
        </header>

        <BrowseFilters genres={GENRES} sorts={sortsList} total={state.total} />

        {state.loading && state.media.length === 0 ? (
          <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-5 lg:gap-x-6 2xl:grid-cols-6">
            {Array.from({ length: 12 }, (_, i) => (
              <li key={i}>
                <PosterSkeleton />
              </li>
            ))}
          </ul>
        ) : state.error && state.media.length === 0 ? (
          <div className="flex flex-col items-center gap-4 py-16 text-center">
            <p className="text-lg text-paper">Unable to load anime catalog right now.</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="press flex h-11 items-center rounded-md bg-blueline px-5 font-medium text-[var(--on-blueline)]"
            >
              Retry
            </button>
          </div>
        ) : state.media.length === 0 ? (
          <div className="flex flex-col items-center gap-5 py-16 text-center">
            <div className="relative flex aspect-[4/3] w-64 items-center justify-center rounded-lg border border-rule bg-ink-1">
              <PegHoles className="absolute left-1/2 top-3 -translate-x-1/2" />
              <span className="font-condensed text-sm uppercase tracking-wide text-graphite">Blank cel</span>
            </div>
            <p className="text-lg text-paper">Nothing on the table. Loosen a filter?</p>
            <Link href="/browse" className="press flex h-11 items-center rounded-md bg-blueline px-5 font-medium text-[var(--on-blueline)]">
              Reset
            </Link>
          </div>
        ) : (
          <>
            <p className="text-sm text-graphite tabular">
              {state.total >= 5000 ? `Showing ${state.media.length}+ titles` : `${state.total.toLocaleString()} titles`}
            </p>
            <BrowseGrid
              initialMedia={state.media}
              initialHasNextPage={state.hasNextPage}
              initialPage={parsed.page}
              queryKey={state.key || queryKey}
            />
          </>
        )}
      </div>
    </PageTransition>
  )
}

export function BrowseClient() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto flex max-w-[1536px] flex-col gap-6 px-4 pt-24 md:px-8 lg:pt-28">
          <div className="skeleton h-12 w-64 rounded-md" />
          <div className="skeleton h-12 rounded-md" />
          <div className="skeleton h-96 rounded-lg" />
        </div>
      }
    >
      <BrowseContent />
    </Suspense>
  )
}
