import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import { buildEpisodes, getAnime } from '@/lib/anilist'
import { cleanDescription, displayTitle, shortDescription, toClientMedia } from '@/lib/format'
import { DetailHero } from '@/components/detail/detail-hero'
import { SectionTabs } from '@/components/detail/section-tabs'
import { EpisodeSheet } from '@/components/detail/episode-sheet'
import { CharactersRail } from '@/components/detail/characters-rail'
import { Relations } from '@/components/detail/relations'
import { CommentsSection } from '@/components/detail/comments'
import { SectionHeading } from '@/components/cel/motifs'
import { PageTransition } from '@/components/shell/page-transition'

type Props = { params: Promise<{ id: string }> }

export const revalidate = 3600

const load = cache(async (idParam: string) => {
  const id = Number(idParam)
  if (!Number.isInteger(id) || id <= 0) notFound()
  const media = await getAnime(id)
  if (!media) notFound()
  return media
})

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const media = await load((await params).id)
  return {
    title: displayTitle(media.title),
    description: shortDescription(media.description).slice(0, 160),
    openGraph: { images: media.bannerImage ? [media.bannerImage] : undefined },
  }
}

export default async function AnimePage({ params }: Props) {
  const media = await load((await params).id)
  const episodes = buildEpisodes(media)
  const compactMedia = toClientMedia(media)
  const compactEpisodes =
    episodes.length > 100
      ? episodes.map((e) => ({
          ...e,
          brief: e.brief && e.brief.length > 120 ? `${e.brief.slice(0, 117)}...` : e.brief,
        }))
      : episodes
  const firstEpisode = episodes.find((e) => e.aired)?.number ?? null
  const characters = media.characters.edges.filter((c) => c.node.image.large)
  const recommendations = media.recommendations.nodes.flatMap((n) => (n.mediaRecommendation ? [n.mediaRecommendation] : []))
  const hasRelated = media.relations.edges.some((r) => r.node.type === 'ANIME') || recommendations.length > 0

  const sections = [
    { id: 'episodes', label: 'Episodes' },
    ...(characters.length ? [{ id: 'characters', label: 'Characters' }] : []),
    ...(hasRelated ? [{ id: 'related', label: 'Related' }] : []),
    { id: 'comments', label: 'Comments' },
  ]

  return (
    <PageTransition>
      <div style={{ '--tint': media.coverImage.color ?? '#5b8cff' } as React.CSSProperties}>
        <DetailHero media={compactMedia} paragraphs={cleanDescription(media.description)} firstEpisode={firstEpisode} />
        <SectionTabs sections={sections} />
        <div className="mx-auto flex max-w-[1536px] flex-col gap-20 px-4 pt-12 md:px-8">
          <section id="episodes" aria-labelledby="episodes-title" className="flex scroll-mt-32 flex-col gap-6">
            <SectionHeading id="episodes-title" eyebrow="Exposure sheet" title="Episodes" />
            <EpisodeSheet
              animeId={media.id}
              media={compactMedia}
              episodes={compactEpisodes}
              duration={media.duration}
              fallbackThumb={media.bannerImage ?? media.coverImage.large}
            />
          </section>
          {characters.length ? (
            <section id="characters" aria-label="Characters" className="scroll-mt-32">
              <CharactersRail characters={characters} />
            </section>
          ) : null}
          {hasRelated ? (
            <section id="related" aria-label="Related" className="scroll-mt-32">
              <Relations relations={media.relations.edges} recommendations={recommendations} />
            </section>
          ) : null}
          <section id="comments" aria-label="Comments" className="scroll-mt-32">
            <CommentsSection animeId={media.id} />
          </section>
        </div>
      </div>
    </PageTransition>
  )
}
