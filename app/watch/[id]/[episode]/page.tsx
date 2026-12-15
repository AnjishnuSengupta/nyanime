import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import { buildEpisodes, getAnime } from '@/lib/anilist'
import { displayTitle } from '@/lib/format'
import { PlayerShell } from '@/components/watch/player-shell'
import { EpisodeSheet } from '@/components/detail/episode-sheet'
import { CommentsSection } from '@/components/detail/comments'
import { PageTransition } from '@/components/shell/page-transition'

type Props = { params: Promise<{ id: string; episode: string }> }

export const revalidate = 3600

const load = cache(async (id: string, episode: string) => {
  const animeId = Number(id)
  const ep = Number(episode)
  if (!Number.isInteger(animeId) || !Number.isInteger(ep) || ep < 1) notFound()
  const media = await getAnime(animeId)
  if (!media) notFound()
  return { media, ep }
})

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id, episode } = await params
  const { media, ep } = await load(id, episode)
  return { title: `${displayTitle(media.title)} EP ${ep}` }
}

export default async function WatchPage({ params }: Props) {
  const { id, episode } = await params
  const { media, ep } = await load(id, episode)
  const episodes = buildEpisodes(media)
  const current = episodes.find((e) => e.number === ep)
  if (episodes.length && !current) notFound()
  const title = displayTitle(media.title)
  const prev = ep > 1 ? ep - 1 : null
  const next = episodes.find((e) => e.number === ep + 1 && e.aired) ? ep + 1 : null

  return (
    <PageTransition>
      <div className="mx-auto flex max-w-[1536px] flex-col gap-10 px-4 pb-8 pt-20 md:px-8 lg:pt-24">
        <div className="flex flex-col gap-8 lg:flex-row">
          <div className="flex min-w-0 flex-1 flex-col gap-6">
            <PlayerShell
              animeId={media.id}
              malId={media.idMal}
              poster={current?.thumbnail ?? media.bannerImage ?? media.coverImage.extraLarge}
              cover={media.coverImage.large}
              color={media.coverImage.color}
              title={title}
              titleEn={media.title.english}
              titleRo={media.title.romaji}
              totalEpisodes={media.episodes ?? episodes.length}
              isMovie={media.format === 'MOVIE'}
              episode={ep}
              episodeTitle={current?.title ?? null}
              episodeBrief={current?.brief ?? null}
              durationMin={media.duration}
              prevHref={prev ? `/watch/${media.id}/${prev}` : null}
              nextHref={next ? `/watch/${media.id}/${next}` : null}
            />
          </div>

          <aside aria-label="Episodes" className="flex w-full shrink-0 flex-col gap-3 lg:w-[380px]">
            <p className="font-condensed text-sm uppercase tracking-wide text-graphite">Exposure sheet</p>
            <div data-lenis-prevent className="max-h-[70dvh] overflow-y-auto overscroll-contain rounded-lg">
              <EpisodeSheet
                animeId={media.id}
                episodes={episodes.map(({ number, title: epTitle, airedAt, aired }) => ({
                  number,
                  title: epTitle,
                  brief: null,
                  thumbnail: null,
                  airedAt,
                  aired,
                }))}
                duration={media.duration}
                fallbackThumb={media.bannerImage}
                current={ep}
                compact
              />
            </div>
          </aside>
        </div>

        <section aria-label="Comments" className="max-w-4xl">
          <CommentsSection animeId={media.id} />
        </section>
      </div>
    </PageTransition>
  )
}
