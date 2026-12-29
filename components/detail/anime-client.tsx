'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { buildEpisodesClient, getAnimeClient } from '@/lib/anilist-client'
import { cleanDescription, displayTitle, shortDescription, toClientMedia } from '@/lib/format'
import { updateClientMeta, upsertClientJsonLd } from '@/components/seo/json-ld'
import type { MediaDetail } from '@/lib/types'
import { DetailHero } from '@/components/detail/detail-hero'
import { SectionTabs } from '@/components/detail/section-tabs'
import { EpisodeSheet } from '@/components/detail/episode-sheet'
import { CharactersRail } from '@/components/detail/characters-rail'
import { Relations } from '@/components/detail/relations'
import { CommentsSection } from '@/components/detail/comments'
import { SectionHeading } from '@/components/cel/motifs'
import { PageTransition } from '@/components/shell/page-transition'

function readAnimeIdFromPath(): number {
  if (typeof window === 'undefined') return 0
  const m = window.location.pathname.match(/^\/anime\/(\d+)/)
  return m ? Number(m[1]) : 0
}

export function AnimeClient({ initialId }: { initialId?: number }) {
  const [animeId, setAnimeId] = useState<number>(() => initialId || 0)
  const [media, setMedia] = useState<MediaDetail | null | undefined>(undefined)

  useEffect(() => {
    const resolved = initialId && initialId > 0 ? initialId : readAnimeIdFromPath()
    setAnimeId(resolved)
    if (!Number.isInteger(resolved) || resolved <= 0) {
      setMedia(null)
      return
    }
    let active = true
    setMedia(undefined)
    getAnimeClient(resolved)
      .then((res) => {
        if (!active) return
        setMedia(res)
        if (res) {
          const title = displayTitle(res.title)
          const desc = shortDescription(res.description)
          const canonicalUrl = `${window.location.origin}/anime/${res.id}`
          const img = res.bannerImage ?? res.coverImage.extraLarge ?? res.coverImage.large
          updateClientMeta({
            title: `${title} · NyAnime`,
            description: desc || `Watch ${title} ad-free in HD on NyAnime.`,
            canonicalUrl,
            image: img,
          })
          upsertClientJsonLd('ld-anime', {
            '@context': 'https://schema.org',
            '@graph': [
              {
                '@type': res.format === 'MOVIE' ? 'Movie' : 'TVSeries',
                name: title,
                ...(res.title.native ? { alternateName: res.title.native } : {}),
                url: canonicalUrl,
                ...(desc ? { description: desc.slice(0, 300) } : {}),
                ...(img ? { image: img } : {}),
                ...(res.genres.length ? { genre: res.genres } : {}),
                ...(res.episodes && res.episodes > 0 ? { numberOfEpisodes: res.episodes } : {}),
                ...(res.seasonYear ? { datePublished: String(res.seasonYear) } : {}),
              },
              {
                '@type': 'BreadcrumbList',
                itemListElement: [
                  { '@type': 'ListItem', position: 1, name: 'Home', item: `${window.location.origin}/` },
                  { '@type': 'ListItem', position: 2, name: 'Browse', item: `${window.location.origin}/browse` },
                  { '@type': 'ListItem', position: 3, name: title, item: canonicalUrl },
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
  }, [initialId])

  if (media === undefined) {
    return (
      <PageTransition>
        <div className="min-h-[65dvh] pt-20">
          <div className="skeleton mx-auto h-[52dvh] max-h-[520px] w-full max-w-[1536px] rounded-xl" />
        </div>
        <div className="mx-auto flex max-w-[1536px] flex-col gap-6 px-4 pt-10 md:px-8">
          <div className="skeleton h-10 w-64 rounded-md" />
          <div className="skeleton h-48 rounded-lg" />
        </div>
      </PageTransition>
    )
  }

  if (!media) {
    return (
      <PageTransition>
        <div className="mx-auto flex min-h-[60dvh] max-w-lg flex-col items-center justify-center gap-5 px-4 pt-24 text-center">
          <p className="font-condensed text-sm uppercase tracking-wide text-graphite">Not found</p>
          <h1 className="font-expanded text-3xl font-extrabold text-paper">Anime unavailable</h1>
          <p className="text-sm text-graphite">
            {animeId > 0
              ? `We couldn't load details for anime #${animeId} right now.`
              : 'No anime ID was provided.'}
          </p>
          <Link href="/browse" className="press flex h-11 items-center rounded-md bg-blueline px-6 font-medium text-[var(--on-blueline)]">
            Browse anime
          </Link>
        </div>
      </PageTransition>
    )
  }

  const episodes = buildEpisodesClient(media)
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
