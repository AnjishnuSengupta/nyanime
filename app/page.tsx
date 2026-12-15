import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { getAiring, getHome } from '@/lib/anilist'
import type { Media } from '@/lib/types'
import { seasonLabel } from '@/lib/format'
import { CelStackSpotlight } from '@/components/home/cel-stack-spotlight'
import { ContinueWatchingRail } from '@/components/home/continue-watching'
import { AiringSheet } from '@/components/home/airing-sheet'
import { Discover } from '@/components/home/discover'
import { GenreCylinder, type GenreTile } from '@/components/home/genre-cylinder'
import { SceneBreak } from '@/components/home/scene-break'
import { SectionHeading } from '@/components/cel/motifs'
import { PageTransition } from '@/components/shell/page-transition'

export const revalidate = 1800

const CYLINDER_GENRES = ['Action', 'Romance', 'Slice of Life', 'Fantasy', 'Mecha', 'Sports', 'Horror', 'Mystery', 'Comedy', 'Sci-Fi']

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

export default async function HomePage() {
  const [home, airing] = await Promise.all([getHome(), getAiring(7)])
  const spotlight = home.trending.filter((m) => m.bannerImage && m.coverImage.extraLarge).slice(0, 6)
  const season = seasonLabel(home.seasonInfo.season, home.seasonInfo.year) ?? 'This season'
  const seasonHref = `/browse?season=${home.seasonInfo.season}&year=${home.seasonInfo.year}`
  const tiles = buildGenreTiles([...home.popular, ...home.trending, ...home.top, ...home.season, ...home.fresh])

  return (
    <PageTransition>
      <CelStackSpotlight items={spotlight} />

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
            <AiringSheet items={airing} />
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
