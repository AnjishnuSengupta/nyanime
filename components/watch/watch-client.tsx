'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { buildEpisodesClient, getAnimeClient } from '@/lib/anilist-client'
import { displayTitle, shortDescription } from '@/lib/format'
import { updateClientMeta, upsertClientJsonLd } from '@/components/seo/json-ld'
import type { MediaDetail } from '@/lib/types'
import { PlayerShell } from '@/components/watch/player-shell'
import { EpisodeSheet } from '@/components/detail/episode-sheet'
import { CommentsSection } from '@/components/detail/comments'
import { PageTransition } from '@/components/shell/page-transition'

function readWatchParamsFromPath(): { animeId: number; ep: number } {
  if (typeof window === 'undefined') return { animeId: 0, ep: 1 }
  const m = window.location.pathname.match(/^\/watch\/(\d+)\/(\d+)/)
  if (!m) return { animeId: 0, ep: 1 }
  return { animeId: Number(m[1]), ep: Math.max(1, Number(m[2]) || 1) }
}

export function WatchClient({
  initialId,
  initialEpisode,
}: {
  initialId?: number
  initialEpisode?: number
}) {
  const [params, setParams] = useState<{ animeId: number; ep: number }>(() => ({
    animeId: initialId || 0,
    ep: initialEpisode || 1,
  }))
  const [media, setMedia] = useState<MediaDetail | null | undefined>(undefined)

  useEffect(() => {
    const resolved =
      initialId && initialId > 0
        ? { animeId: initialId, ep: Math.max(1, initialEpisode || 1) }
        : readWatchParamsFromPath()
    setParams(resolved)
    if (!Number.isInteger(resolved.animeId) || resolved.animeId <= 0) {
      setMedia(null)
      return
    }
    let active = true
    setMedia(undefined)
    getAnimeClient(resolved.animeId)
      .then((res) => {
        if (!active) return
        setMedia(res)
        if (res) {
          const title = displayTitle(res.title)
          const pageTitle = `${title} EP ${resolved.ep} · NyAnime`
          const canonicalUrl = `${window.location.origin}/watch/${res.id}/${resolved.ep}`
          const img = res.bannerImage ?? res.coverImage.extraLarge ?? res.coverImage.large
          const desc = shortDescription(res.description) || `Watch ${title} episode ${resolved.ep} ad-free in HD with Sub and Dub on NyAnime.`
          updateClientMeta({ title: pageTitle, description: desc, canonicalUrl, image: img })
          upsertClientJsonLd('ld-watch', {
            '@context': 'https://schema.org',
            '@graph': [
              {
                '@type': 'VideoObject',
                name: `${title} Episode ${resolved.ep}`,
                description: desc.slice(0, 300),
                ...(img ? { thumbnailUrl: img } : {}),
                ...(res.seasonYear ? { uploadDate: `${res.seasonYear}-01-01` } : {}),
                embedUrl: canonicalUrl,
              },
              {
                '@type': 'BreadcrumbList',
                itemListElement: [
                  { '@type': 'ListItem', position: 1, name: 'Home', item: `${window.location.origin}/` },
                  { '@type': 'ListItem', position: 2, name: title, item: `${window.location.origin}/anime/${res.id}` },
                  { '@type': 'ListItem', position: 3, name: `Episode ${resolved.ep}`, item: canonicalUrl },
                ],
              },
            ],
          })
        }
      })
      .catch(() => {
        if (active) setMedia(null)
      })
    return () => {
      active = false
    }
  }, [initialId, initialEpisode])

  if (media === undefined) {
    return (
      <PageTransition>
        <div className="mx-auto flex max-w-[1536px] flex-col gap-8 px-4 pb-8 pt-20 md:px-8 lg:flex-row lg:pt-24">
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <div className="skeleton aspect-video w-full rounded-xl" />
            <div className="skeleton h-10 w-72 rounded-md" />
          </div>
          <div className="skeleton h-[60dvh] w-full shrink-0 rounded-lg lg:w-[380px]" />
        </div>
      </PageTransition>
    )
  }

  if (!media) {
    return (
      <PageTransition>
        <div className="mx-auto flex min-h-[60dvh] max-w-lg flex-col items-center justify-center gap-5 px-4 pt-24 text-center">
          <h1 className="font-expanded text-3xl font-extrabold text-paper">Episode unavailable</h1>
          <p className="text-sm text-graphite">
            {params.animeId > 0
              ? `Could not load anime #${params.animeId} episode ${params.ep}.`
              : 'No anime or episode specified.'}
          </p>
          <Link href="/browse" className="press flex h-11 items-center rounded-md bg-blueline px-6 font-medium text-[var(--on-blueline)]">
            Browse anime
          </Link>
        </div>
      </PageTransition>
    )
  }

  const ep = params.ep
  const episodes = buildEpisodesClient(media)
  const current = episodes.find((e) => e.number === ep)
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
