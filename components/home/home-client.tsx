'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { getAiringClient, getHomeClient } from '@/lib/anilist-client'
import type { HomeData } from '@/lib/catalog-constants'
import type { AiringItem, Media } from '@/lib/types'
import { seasonLabel } from '@/lib/format'
import { CelStackSpotlight } from '@/components/home/cel-stack-spotlight'
import { ContinueWatchingRail } from '@/components/home/continue-watching'
import { AiringSheet } from '@/components/home/airing-sheet'
import { Discover } from '@/components/home/discover'
import { GenreCylinder, type GenreTile } from '@/components/home/genre-cylinder'
import { SceneBreak } from '@/components/home/scene-break'
import { SectionHeading } from '@/components/cel/motifs'
import { PageTransition } from '@/components/shell/page-transition'

const CYLINDER_GENRES = [
  'Action',
  'Romance',
  'Slice of Life',
  'Fantasy',
  'Mecha',
  'Sports',
  'Horror',
  'Mystery',
  'Comedy',
  'Sci-Fi',
]

function buildGenreTiles(pool: Media[]): GenreTile[] {
  const seen = new Set<number>()
  const unique = pool.filter((m) => !seen.has(m.id) && seen.add(m.id))
  return CYLINDER_GENRES.map((name) => ({
    name,
    posters: unique
      .filter((m) => m.genres.includes(name) && m.coverImage.large)
      .slice(0, 3)
      .map((m) => ({ src: m.coverImage.large!, color: m.coverImage.color })),
  })).filter((t) => t.posters.length >= 2)
}

export function HomeClient({
  initialHome = null,
  initialAiring = null,
}: {
  initialHome?: HomeData | null
  initialAiring?: AiringItem[] | null
}) {
  const [home, setHome] = useState<HomeData | null>(initialHome)
  const [airing, setAiring] = useState<AiringItem[] | null>(initialAiring)
  const [error, setError] = useState(false)

  useEffect(() => {
    if (initialHome && initialAiring) return
    let active = true
    Promise.all([getHomeClient(), getAiringClient(7)])
      .then(([h, a]) => {
        if (!active) return
        setHome(h)
        setAiring(a)
      })
      .catch(() => {
        if (!active) return
        setError(true)
      })
    return () => {
      active = false
    }
  }, [initialHome, initialAiring])

  if (!home) {
    return (
      <PageTransition>
        <h1 className="sr-only">NyAnime — Ad-Free Anime Streaming &amp; Airing Schedule</h1>
        <div className="min-h-[70dvh] w-full bg-ink-0 pt-20">
          <div className="skeleton mx-auto h-[58dvh] max-h-[620px] w-full max-w-[1536px] rounded-none md:rounded-xl" />
        </div>
        <div className="relative mx-auto flex max-w-[1536px] flex-col gap-12 px-4 pt-12 md:px-8">
          <ContinueWatchingRail />
          {error ? (
            <div className="flex flex-col items-center gap-4 rounded-xl border border-rule bg-ink-1 px-6 py-12 text-center">
              <p className="text-base text-paper">Unable to load the catalog right now.</p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="press flex h-10 items-center rounded-md bg-blueline px-5 text-sm font-medium text-[var(--on-blueline)]"
              >
                Retry
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
              {Array.from({ length: 12 }, (_, i) => (
                <div key={i} className="skeleton aspect-[2/3] rounded-md" />
              ))}
            </div>
          )}
        </div>
      </PageTransition>
    )
  }

  const spotlight = home.trending.filter((m) => m.bannerImage && m.coverImage.extraLarge).slice(0, 6)
  const fallbackSpotlight = spotlight.length > 0 ? spotlight : home.trending.slice(0, 6)
  const season = seasonLabel(home.seasonInfo.season, home.seasonInfo.year) ?? 'This season'
  const seasonHref = `/browse?season=${home.seasonInfo.season}&year=${home.seasonInfo.year}`
  const tiles = buildGenreTiles([...home.popular, ...home.trending, ...home.top, ...home.season, ...home.fresh])

  return (
    <PageTransition>
      <h1 className="sr-only">NyAnime — Ad-Free Anime Streaming &amp; Airing Schedule</h1>
      <CelStackSpotlight items={fallbackSpotlight} />

      <div className="relative mx-auto flex max-w-[1536px] flex-col gap-20 px-4 pt-12 md:gap-28 md:px-8">
        <ContinueWatchingRail />

        <section aria-labelledby="airing-title" className="flex flex-col gap-6">
          <SectionHeading
            id="airing-title"
            eyebrow="Exposure sheet"
            title="On the table this week"
            action={
              <Link href="/schedule" className="flex items-center gap-1 text-sm text-graphite hover:text-paper">
                Full schedule
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            }
          />
          <div className="lg:overflow-hidden lg:rounded-lg lg:border lg:border-rule">
            <AiringSheet items={airing ?? []} />
          </div>
        </section>

        <Discover
          tabs={[
            { key: 'trending', label: 'Trending', items: home.trending, href: '/browse?sort=trending' },
            { key: 'popular', label: 'Popular', items: home.popular, href: '/browse?sort=popular' },
            { key: 'season', label: 'This Season', items: home.season, href: seasonHref },
            { key: 'new', label: 'New', items: home.fresh, href: '/browse?sort=newest&status=RELEASING' },
            { key: 'top', label: 'Top Rated', items: home.top, href: '/browse?sort=score' },
          ]}
        />

        {home.season[0] ? (
          <SceneBreak
            label={season}
            total={home.seasonTotal}
            href={seasonHref}
            backdrop={home.season.find((m) => m.bannerImage) ?? home.season[0]}
            posters={home.season.slice(1, 4)}
          />
        ) : null}

        {tiles.length >= 6 ? (
          <div className="cv-auto">
            <GenreCylinder tiles={tiles} />
          </div>
        ) : null}
      </div>
    </PageTransition>
  )
}
