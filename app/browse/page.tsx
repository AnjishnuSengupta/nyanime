import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'
import { browseAnime, GENRES, SORTS } from '@/lib/anilist'
import { BrowseFilters } from '@/components/browse/browse-filters'
import { BrowseGrid } from '@/components/browse/browse-grid'
import { PegHoles } from '@/components/cel/motifs'
import { PageTransition } from '@/components/shell/page-transition'

export const metadata: Metadata = {
  title: 'Browse',
  description: 'Filter every anime by genre, year, season, format and status.',
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ''
const SEASON_VALUES = ['WINTER', 'SPRING', 'SUMMER', 'FALL']
const FORMAT_VALUES = ['TV', 'TV_SHORT', 'MOVIE', 'SPECIAL', 'OVA', 'ONA']
const STATUS_VALUES = ['RELEASING', 'FINISHED', 'NOT_YET_RELEASED']

export default async function BrowsePage({ searchParams }: Props) {
  const sp = await searchParams
  const q = one(sp.q).slice(0, 80)
  const genres = one(sp.genre).split(',').filter((g) => GENRES.includes(g))
  const year = Number(one(sp.year)) || undefined
  const season = SEASON_VALUES.includes(one(sp.season)) ? one(sp.season) : undefined
  const format = FORMAT_VALUES.includes(one(sp.format)) ? one(sp.format) : undefined
  const status = STATUS_VALUES.includes(one(sp.status)) ? one(sp.status) : undefined
  const scoreRaw = Number(one(sp.score))
  const scoreMin = Number.isFinite(scoreRaw) && scoreRaw >= 5 && scoreRaw <= 9 ? scoreRaw : undefined
  const sort = one(sp.sort) in SORTS ? one(sp.sort) : undefined
  const page = Math.max(1, Math.min(200, Number(one(sp.page)) || 1))

  const { media, total, hasNextPage } = await browseAnime({ q, genres, year, season, format, status, scoreMin, sort, page })
  const queryKey = JSON.stringify({ q, genres, year, season, format, status, scoreMin, sort, page })

  return (
    <PageTransition>
      <div className="mx-auto flex max-w-[1536px] flex-col gap-6 px-4 pt-24 md:px-8 lg:pt-28">
        <header className="flex flex-col gap-1">
          <p className="font-condensed text-sm uppercase tracking-wide text-graphite">Browse</p>
          <h1 className="font-expanded text-3xl font-extrabold text-balance md:text-5xl">
            {q ? `Results for "${q}"` : 'Everything on the table'}
          </h1>
        </header>

        <Suspense fallback={<div className="skeleton h-12 rounded-md" />}>
          <BrowseFilters
            genres={GENRES}
            sorts={Object.entries(SORTS).map(([value, s]) => ({ value, label: s.label }))}
            total={total}
          />
        </Suspense>

        {media.length === 0 ? (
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
              {total >= 5000 ? `Showing ${media.length}+ titles` : `${total.toLocaleString()} titles`}
            </p>
            <Suspense fallback={<div className="skeleton h-96 rounded-lg" />}>
              <BrowseGrid initialMedia={media} initialHasNextPage={hasNextPage} initialPage={page} queryKey={queryKey} />
            </Suspense>
          </>
        )}
      </div>
    </PageTransition>
  )
}
