'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useRef, useState, ViewTransition } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { useGSAP } from '@gsap/react'
import { Bookmark, Check, ChevronDown, Film, Heart, Play, Share2, Star } from 'lucide-react'
import type { Media } from '@/lib/types'
import { altTitle, displayTitle, formatLabel, scoreLabel, seasonLabel, statusLabel } from '@/lib/format'
import { Countdown } from '@/components/anime/countdown'
import { Crosshairs } from '@/components/cel/motifs'
import { isLowEndDevice } from '@/hooks/use-client-env'
import { type LibraryStatus, useUserState, userActions } from '@/lib/user-store'
import { Synopsis } from './synopsis'
import { TrailerModal } from './trailer-modal'
import { cn } from '@/lib/utils'

gsap.registerPlugin(ScrollTrigger, useGSAP)

const STATUS_LABELS: { value: LibraryStatus; label: string }[] = [
  { value: 'watching', label: 'Watching' },
  { value: 'plan', label: 'Plan to watch' },
  { value: 'completed', label: 'Completed' },
]

export function DetailHero({ media, paragraphs, firstEpisode }: { media: Media; paragraphs: string[]; firstEpisode: number | null }) {
  const ref = useRef<HTMLElement>(null)
  const posterRef = useRef<HTMLDivElement>(null)
  const state = useUserState()
  const saved = state.library[media.id]
  const progress = state.progress[media.id]
  const dub = state.playback.audio === 'dub'

  const [copied, setCopied] = useState(false)
  const [libOpen, setLibOpen] = useState(false)
  const [stampKey, setStampKey] = useState(0)
  const [trailerOpen, setTrailerOpen] = useState(false)
  const [resolvedTrailerId, setResolvedTrailerId] = useState<string | null>(
    media.trailer?.site === 'youtube' && media.trailer.id ? media.trailer.id : null
  )
  const [trailerLoading, setTrailerLoading] = useState(false)

  useEffect(() => {
    setResolvedTrailerId(media.trailer?.site === 'youtube' && media.trailer.id ? media.trailer.id : null)
    setTrailerOpen(false)
  }, [media.id, media.trailer?.id, media.trailer?.site])

  const ytKey = process.env.NEXT_PUBLIC_YOUTUBE_API_KEY
  const canPlayTrailer = Boolean(resolvedTrailerId || ytKey)

  const openTrailer = async () => {
    if (resolvedTrailerId) {
      setTrailerOpen(true)
      return
    }
    if (!ytKey || trailerLoading) return
    setTrailerLoading(true)
    try {
      const q = encodeURIComponent(`${displayTitle(media.title)} anime official trailer`)
      const res = await fetch(
        `https://www.googleapis.com/youtube/v3/search?part=snippet&q=${q}&type=video&maxResults=1&key=${ytKey}`
      )
      if (res.ok) {
        const data = (await res.json()) as { items?: Array<{ id?: { videoId?: string } }> }
        const found = data.items?.[0]?.id?.videoId
        if (found) {
          setResolvedTrailerId(found)
          setTrailerOpen(true)
        }
      }
    } catch {
      // Ignore trailer lookup failure
    } finally {
      setTrailerLoading(false)
    }
  }

  const title = displayTitle(media.title)
  const romaji = altTitle(media.title)
  const tint = media.coverImage.color ?? '#5b8cff'
  const score = scoreLabel(media.averageScore)

  useGSAP(
    () => {
      const mm = gsap.matchMedia()
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.to('[data-layer="banner"]', {
          yPercent: 40,
          ease: 'none',
          scrollTrigger: { trigger: ref.current, start: 'top top', end: 'bottom top', scrub: true },
        })
      })
      return () => mm.revert()
    },
    { scope: ref },
  )

  useEffect(() => {
    const el = posterRef.current
    if (!el || !window.matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)').matches) return
    if (isLowEndDevice()) return
    let raf = 0
    const target = { x: 0, y: 0 }
    const cur = { x: 0, y: 0 }
    const loop = () => {
      cur.x += (target.x - cur.x) * 0.1
      cur.y += (target.y - cur.y) * 0.1
      el.style.transform = `perspective(900px) rotateX(${(-cur.y * 6).toFixed(2)}deg) rotateY(${(cur.x * 6).toFixed(2)}deg)`
      raf = Math.abs(target.x - cur.x) + Math.abs(target.y - cur.y) > 0.001 ? requestAnimationFrame(loop) : 0
    }
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect()
      target.x = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1))
      target.y = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1))
      if (!raf) raf = requestAnimationFrame(loop)
    }
    const onLeave = () => {
      target.x = 0
      target.y = 0
      if (!raf) raf = requestAnimationFrame(loop)
    }
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerleave', onLeave)
    return () => {
      cancelAnimationFrame(raf)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerleave', onLeave)
    }
  }, [])

  const share = async () => {
    const url = window.location.href
    if (navigator.share) {
      await navigator.share({ title, url }).catch(() => {})
      return
    }
    await navigator.clipboard.writeText(url)
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  const pickStatus = (status: LibraryStatus | null) => {
    userActions.setLibraryStatus(media, status)
    if (status) setStampKey((k) => k + 1)
    setLibOpen(false)
  }

  const knownEpisodes =
    media.episodes && media.episodes > 0
      ? media.episodes
      : media.nextAiringEpisode && media.nextAiringEpisode.episode > 1
        ? media.nextAiringEpisode.episode - 1
        : 0
  const remainingEpisodes =
    knownEpisodes > 1 ? Math.max(0, knownEpisodes - (saved?.watchedEpisodes?.length ?? 0)) : 0
  const bingeMinutes = media.duration && remainingEpisodes > 0 ? remainingEpisodes * media.duration : 0
  const bingeLabel =
    bingeMinutes >= 60
      ? `${Math.floor(bingeMinutes / 60)}h${bingeMinutes % 60 ? ` ${bingeMinutes % 60}m` : ''}`
      : bingeMinutes > 0
        ? `${bingeMinutes}m`
        : null
  const bingePrefix = saved?.watchedEpisodes?.length
    ? 'Left'
    : media.episodes
      ? 'Binge'
      : 'Catch-up'

  const meta = [
    formatLabel(media.format),
    media.episodes ? `${media.episodes} eps` : null,
    media.duration ? `${media.duration} min` : null,
    bingeLabel ? `${bingePrefix}: ~${bingeLabel}` : null,
    statusLabel(media.status),
    seasonLabel(media.season, media.seasonYear),
    media.studios.nodes[0]?.name,
  ].filter(Boolean)

  const resumeEp = progress?.episode ?? firstEpisode
  const watchHref = resumeEp ? `/watch/${media.id}/${resumeEp}${dub ? '?audio=dub' : ''}` : null
  const watchText = progress ? `Continue EP ${progress.episode}` : firstEpisode ? `Watch EP ${firstEpisode}` : null

  return (
    <section
      ref={ref}
      className="relative isolate overflow-hidden"
      style={{ '--tint': tint } as React.CSSProperties}
      aria-labelledby="anime-title"
    >
      <div data-layer="banner" className="grain absolute inset-x-0 top-0 -z-10 h-[52svh] lg:h-full">
        {media.bannerImage || media.coverImage.extraLarge ? (
          <Image
            src={media.bannerImage ?? media.coverImage.extraLarge!}
            alt=""
            fill
            priority
            sizes="100vw"
            className={cn('object-cover [filter:saturate(0.8)_brightness(0.55)]', !media.bannerImage && 'blur-2xl')}
          />
        ) : null}
        <div
          className="absolute inset-0"
          style={{ background: 'linear-gradient(to top, var(--ink-0) 2%, color-mix(in oklab, var(--ink-0) 30%, transparent) 55%, transparent)' }}
        />
      </div>

      <div className="mx-auto flex max-w-[1536px] flex-col gap-8 px-4 pb-12 pt-[28svh] md:px-8 lg:min-h-[86svh] lg:flex-row lg:items-end lg:gap-14 lg:pt-40">
        <div className="relative mx-auto w-[min(56vw,240px)] shrink-0 lg:mx-0 lg:w-[300px]">
          <Crosshairs className="hidden lg:block" />
          <div ref={posterRef} className="will-change-transform">
            <ViewTransition name={`poster-${media.id}`} share="auto" default="none">
              <div
                className="relative aspect-[2/3] overflow-hidden rounded-lg bg-ink-1 shadow-[20px_30px_60px_-24px_rgb(0_0_0/0.9)]"
                style={{ boxShadow: `inset 0 1px 0 rgb(236 232 223 / 0.3), inset 0 0 0 1px ${tint}55, 20px 30px 60px -24px rgb(0 0 0 / 0.9)` }}
              >
                {media.coverImage.extraLarge ? (
                  <Image
                    src={media.coverImage.extraLarge}
                    alt={`${title} poster`}
                    fill
                    priority
                    sizes="(min-width: 1024px) 300px, 56vw"
                    className="object-cover"
                  />
                ) : null}
              </div>
            </ViewTransition>
          </div>
        </div>

        <div className="relative flex min-w-0 flex-1 flex-col gap-4">
          <div
            aria-hidden
            className="absolute -inset-x-8 -inset-y-10 -z-10"
            style={{
              background:
                'radial-gradient(closest-side, color-mix(in oklab, color-mix(in oklab, var(--ink-0) 88%, var(--tint)) 85%, transparent), transparent)',
            }}
          />
          {media.title.native ? (
            <p lang="ja" className="text-sm text-paper/80">
              {media.title.native}
            </p>
          ) : null}
          <h1
            id="anime-title"
            className="font-display text-[clamp(2rem,7vw,2.75rem)] font-extrabold leading-[1.02] tracking-tight text-balance [font-stretch:100%] lg:text-[clamp(2.75rem,4.4vw,4.5rem)] lg:[font-stretch:125%]"
          >
            {title}
          </h1>
          {romaji ? <p className="text-sm text-graphite">{romaji}</p> : null}

          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-paper/85 tabular">
            {score ? (
              <span className="flex items-center gap-1 text-paper">
                <Star className="size-3.5 fill-current" aria-hidden />
                <span className="sr-only">Score</span>
                {score}
              </span>
            ) : null}
            {meta.map((m) => (
              <span key={String(m)}>{m}</span>
            ))}
          </p>

          {media.nextAiringEpisode ? (
            <p className="flex items-center gap-2 text-sm text-paper">
              <span className="peg-live h-2 w-4 rounded-full bg-blueline" aria-hidden />
              <span>
                {`EP ${media.nextAiringEpisode.episode} airs in `}
                <Countdown airingAt={media.nextAiringEpisode.airingAt} />
              </span>
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {media.genres.map((g) => (
              <Link
                key={g}
                href={`/browse?genre=${encodeURIComponent(g)}`}
                className="press rounded-full border border-rule bg-ink-0/40 px-3 py-1 text-sm text-paper/90 hover:border-paper/40"
              >
                {g}
              </Link>
            ))}
          </div>

          <Synopsis paragraphs={paragraphs} />

          <div className="mt-2 flex flex-wrap items-center gap-3">
            {watchHref && watchText ? (
              <Link
                href={watchHref}
                prefetch={false}
                className="press flex h-12 items-center justify-center gap-2 rounded-md bg-blueline px-6 font-medium text-[var(--on-blueline)] hover:bg-blueline/90"
              >
                <Play className="size-4 fill-current" aria-hidden />
                {watchText}
              </Link>
            ) : (
              <span className="flex h-12 items-center justify-center rounded-md border border-rule px-6 text-graphite">
                Not aired yet
              </span>
            )}

            {/* + Library with cel-stamp animation */}
            <div className="relative">
              <div className="flex">
                <button
                  type="button"
                  onClick={() => {
                    if (!saved) pickStatus('watching')
                    else setLibOpen((o) => !o)
                  }}
                  className={cn(
                    'press relative flex h-12 items-center gap-2 rounded-l-md border px-4 font-medium transition-colors',
                    saved ? 'border-blueline bg-blueline/15 text-paper' : 'border-paper/30 text-paper hover:border-paper/60',
                  )}
                >
                  <span className="relative flex size-4 items-center justify-center">
                    {saved ? <Check className="size-4 text-blueline" aria-hidden /> : <Bookmark className="size-4" aria-hidden />}
                    <AnimatePresence>
                      {stampKey > 0 ? (
                        <motion.span
                          key={stampKey}
                          aria-hidden
                          initial={{ opacity: 0.7, scale: 0.9, y: 0 }}
                          animate={{ opacity: 0, scale: 1.5, y: -14 }}
                          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                          className="pointer-events-none absolute inset-0 flex items-center justify-center text-blueline"
                        >
                          <Check className="size-4" />
                        </motion.span>
                      ) : null}
                    </AnimatePresence>
                  </span>
                  <span>{saved ? STATUS_LABELS.find((s) => s.value === saved.status)?.label ?? 'In library' : '+ Library'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLibOpen((o) => !o)}
                  aria-label="Choose library status"
                  aria-expanded={libOpen}
                  className={cn(
                    'press flex h-12 w-10 items-center justify-center rounded-r-md border border-l-0 transition-colors',
                    saved ? 'border-blueline bg-blueline/15 text-paper' : 'border-paper/30 text-paper hover:border-paper/60',
                  )}
                >
                  <ChevronDown className="size-4" aria-hidden />
                </button>
              </div>

              <AnimatePresence>
                {libOpen ? (
                  <motion.div
                    initial={{ opacity: 0, y: 6, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 4, scale: 0.96 }}
                    transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    style={{ transformOrigin: 'top left' }}
                    className="acetate absolute left-0 top-14 z-30 flex w-48 flex-col rounded-lg border border-rule p-1"
                  >
                    {STATUS_LABELS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => pickStatus(opt.value)}
                        className={cn(
                          'press flex h-10 items-center justify-between rounded-md px-3 text-sm',
                          saved?.status === opt.value ? 'bg-blueline/15 text-paper' : 'text-graphite hover:text-paper',
                        )}
                      >
                        {opt.label}
                        {saved?.status === opt.value ? <Check className="size-4 text-blueline" aria-hidden /> : null}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        userActions.toggleFavorite(media)
                        setStampKey((k) => k + 1)
                        setLibOpen(false)
                      }}
                      className="press flex h-10 items-center justify-between rounded-md px-3 text-sm text-paper hover:bg-ink-0/60"
                    >
                      <span>{saved?.favorite ? 'Unfavorite' : 'Favorite'}</span>
                      <Heart className={cn('size-4', saved?.favorite && 'fill-blueline text-blueline')} aria-hidden />
                    </button>
                    {saved ? (
                      <button
                        type="button"
                        onClick={() => {
                          userActions.removeFromLibrary(media.id)
                          setLibOpen(false)
                        }}
                        className="press flex h-10 items-center rounded-md border-t border-rule px-3 text-sm text-graphite hover:text-paper"
                      >
                        Remove
                      </button>
                    ) : null}
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>

            <button
              type="button"
              onClick={share}
              className="press flex h-12 items-center justify-center gap-2 rounded-md border border-paper/30 px-5 font-medium text-paper hover:border-paper/60"
            >
              {copied ? <Check className="size-4" aria-hidden /> : <Share2 className="size-4" aria-hidden />}
              {copied ? 'Link copied' : 'Share'}
            </button>

            {canPlayTrailer ? (
              <button
                type="button"
                onClick={openTrailer}
                disabled={trailerLoading}
                className="press flex h-12 items-center justify-center gap-2 rounded-md border border-paper/30 px-5 font-medium text-paper hover:border-blueline disabled:opacity-60"
              >
                <Film className="size-4 text-blueline" aria-hidden />
                {trailerLoading ? 'Loading...' : 'Trailer'}
              </button>
            ) : null}

            <button
              type="button"
              role="switch"
              aria-checked={dub}
              onClick={() => userActions.updatePlayback({ audio: dub ? 'sub' : 'dub' })}
              className="press flex h-12 items-center gap-3 rounded-md border border-rule px-4 text-sm text-paper"
            >
              <span className={cn(!dub ? 'text-paper' : 'text-graphite')}>Sub</span>
              <span className="relative inline-block h-6 w-10 shrink-0 rounded-full bg-ink-0 shadow-[inset_0_0_0_1px_var(--rule)]">
                <span
                  className={cn(
                    'absolute left-0 top-1 block size-4 rounded-full bg-blueline transition-transform duration-[220ms] ease-[var(--ease-out)]',
                    dub ? 'translate-x-5' : 'translate-x-1',
                  )}
                />
              </span>
              <span className={cn(dub ? 'text-paper' : 'text-graphite')}>Dub</span>
            </button>
          </div>
        </div>
      </div>

      <TrailerModal
        open={trailerOpen}
        title={title}
        youtubeId={resolvedTrailerId}
        onClose={() => setTrailerOpen(false)}
      />
    </section>
  )
}
