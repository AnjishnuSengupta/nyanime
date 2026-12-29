'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useRef, useState, ViewTransition } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Bookmark, Check, Play, Star, X } from 'lucide-react'
import type { Media } from '@/lib/types'
import { displayTitle, formatLabel, scoreLabel, shortDescription } from '@/lib/format'
import { isLowEndDevice } from '@/hooks/use-client-env'
import { getMediaProxyFallbackUrl } from '@/lib/cloud-pool'
import { useUserState, userActions } from '@/lib/user-store'
import { cn } from '@/lib/utils'

export function PosterCard({
  media,
  morph = false,
  priority = false,
  sizes = '(min-width: 1280px) 16vw, (min-width: 768px) 25vw, 45vw',
}: {
  media: Media
  morph?: boolean
  priority?: boolean
  sizes?: string
}) {
  const title = displayTitle(media.title)
  const tint = media.coverImage.color ?? '#8a94a3'
  const score = scoreLabel(media.averageScore)
  const src = media.coverImage.extraLarge ?? media.coverImage.large
  const state = useUserState()
  const saved = Boolean(state.library[media.id])

  const cardRef = useRef<HTMLDivElement>(null)
  const holdTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const heldRef = useRef(false)
  const [sheet, setSheet] = useState(false)

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || isLowEndDevice()) return
    const el = cardRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const x = ((e.clientX - r.left) / r.width) * 2 - 1
    const y = ((e.clientY - r.top) / r.height) * 2 - 1
    el.style.transform = `perspective(900px) translateY(-6px) rotateX(${(-y * 5).toFixed(2)}deg) rotateY(${(x * 5).toFixed(2)}deg)`
  }

  const onPointerLeave = () => {
    const el = cardRef.current
    if (el) el.style.transform = ''
  }

  const onTouchStart = () => {
    heldRef.current = false
    clearTimeout(holdTimer.current)
    holdTimer.current = setTimeout(() => {
      heldRef.current = true
      setSheet(true)
    }, 450)
  }

  const onTouchEnd = () => {
    clearTimeout(holdTimer.current)
  }

  const toggleSave = () => {
    if (saved) userActions.removeFromLibrary(media.id)
    else userActions.setLibraryStatus(media, 'plan')
  }

  const poster = (
    <div
      className="relative aspect-[2/3] overflow-hidden rounded-md bg-ink-1"
      style={{ boxShadow: `inset 0 1px 0 ${tint}66, 0 14px 30px -18px rgb(0 0 0 / 0.8)` }}
    >
      <div className="skeleton absolute inset-0" aria-hidden />
      {src ? (
        <Image
          src={src}
          alt={`${title} poster`}
          fill
          sizes={sizes}
          priority={priority}
          className="object-cover"
          onError={(e) => {
            const img = e.currentTarget
            if (img.dataset.proxyTried === '2') return
            if (!img.dataset.proxyTried) {
              img.dataset.proxyTried = '1'
              img.src = getMediaProxyFallbackUrl(src)
              return
            }
            img.dataset.proxyTried = '2'
            img.src = `/api/media?src=${encodeURIComponent(src)}`
          }}
        />
      ) : null}
    </div>
  )

  return (
    <>
      <div className="group relative flex flex-col">
        <div
          ref={cardRef}
          onPointerMove={onPointerMove}
          onPointerLeave={onPointerLeave}
          className="relative transition-transform duration-[220ms] ease-[var(--ease-out)] will-change-transform"
        >
          <Link
            href={`/anime/${media.id}`}
            prefetch={false}
            onClick={(e) => {
              if (heldRef.current) {
                e.preventDefault()
                heldRef.current = false
              }
            }}
            onTouchStart={onTouchStart}
            onTouchEnd={onTouchEnd}
            onTouchMove={onTouchEnd}
            onContextMenu={(e) => {
              if (window.matchMedia('(pointer: coarse)').matches) {
                e.preventDefault()
                setSheet(true)
              }
            }}
            className="press block rounded-md"
          >
            {morph ? (
              <ViewTransition name={`poster-${media.id}`} share="auto" default="none">
                {poster}
              </ViewTransition>
            ) : (
              poster
            )}
          </Link>

          {/* Desktop hover acetate layer (sibling to Link, no nested interactive elements) */}
          <div className="acetate pointer-events-none absolute inset-x-0 bottom-0 hidden h-[48%] translate-y-2 flex-col justify-end gap-2 rounded-b-md p-3 opacity-0 transition-[transform,opacity] duration-[220ms] ease-[var(--ease-out)] group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:flex">
            <p className="line-clamp-2 text-sm leading-snug text-paper/90">{shortDescription(media.description)}</p>
            <p className="truncate text-sm text-graphite">{media.genres.slice(0, 2).join(' · ')}</p>
            <div className="mt-0.5 flex gap-1.5">
              <Link
                href={`/watch/${media.id}/1`}
                prefetch={false}
                className="press inline-flex h-8 flex-1 items-center justify-center gap-1 rounded bg-blueline px-2 text-sm font-medium text-[var(--on-blueline)]"
              >
                <Play className="size-3.5 fill-current" aria-hidden />
                Watch
              </Link>
              <button
                type="button"
                onClick={toggleSave}
                aria-label={saved ? `Remove ${title} from library` : `Add ${title} to library`}
                className={cn(
                  'press inline-flex h-8 items-center justify-center gap-1 rounded border px-2.5 text-sm',
                  saved ? 'border-blueline bg-blueline/20 text-paper' : 'border-paper/25 bg-ink-0/60 text-paper hover:border-paper/50',
                )}
              >
                {saved ? <Check className="size-3.5 text-blueline" aria-hidden /> : <Bookmark className="size-3.5" aria-hidden />}
              </button>
            </div>
          </div>
        </div>

        <Link href={`/anime/${media.id}`} prefetch={false} className="mt-3 line-clamp-2 text-sm font-medium leading-snug text-pretty text-paper hover:text-blueline">
          {title}
        </Link>
        <p className="mt-1 flex items-center gap-2 text-sm text-graphite tabular">
          {score ? (
            <span className="flex items-center gap-1 text-paper">
              <Star className="size-3.5 fill-current" aria-hidden />
              <span className="sr-only">Score</span>
              {score}
            </span>
          ) : null}
          {formatLabel(media.format) ? <span>{formatLabel(media.format)}</span> : null}
          {media.seasonYear ? <span>{media.seasonYear}</span> : null}
        </p>
      </div>

      <AnimatePresence>
        {sheet ? (
          <motion.div
            className="fixed inset-0 z-[70] bg-ink-0/75"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSheet(false)}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label={title}
              data-lenis-prevent
              onClick={(e) => e.stopPropagation()}
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 380, damping: 40 }}
              className="fixed inset-x-0 bottom-0 flex flex-col gap-3 rounded-t-2xl border-t border-rule bg-ink-1 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
            >
              <div className="flex items-center justify-between">
                <p className="truncate font-display text-base font-bold text-paper">{title}</p>
                <button
                  type="button"
                  aria-label="Close quick actions"
                  onClick={() => setSheet(false)}
                  className="press flex size-11 items-center justify-center text-graphite"
                >
                  <X className="size-5" aria-hidden />
                </button>
              </div>
              <Link
                href={`/watch/${media.id}/1`}
                prefetch={false}
                onClick={() => setSheet(false)}
                className="press flex h-12 items-center justify-center gap-2 rounded-md bg-blueline font-medium text-[var(--on-blueline)]"
              >
                <Play className="size-4 fill-current" aria-hidden />
                Watch EP 1
              </Link>
              <button
                type="button"
                onClick={() => {
                  if (saved) userActions.removeFromLibrary(media.id)
                  else userActions.setLibraryStatus(media, 'watching')
                  setSheet(false)
                }}
                className="press flex h-12 items-center justify-center gap-2 rounded-md border border-rule text-paper"
              >
                {saved ? <Check className="size-4 text-blueline" aria-hidden /> : <Bookmark className="size-4" aria-hidden />}
                {saved ? 'Remove from Library' : '+ Library'}
              </button>
              <Link
                href={`/anime/${media.id}`}
                prefetch={false}
                onClick={() => setSheet(false)}
                className="press flex h-12 items-center justify-center rounded-md border border-rule text-graphite"
              >
                Open details
              </Link>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  )
}

export function PosterSkeleton() {
  return (
    <div className="flex flex-col" aria-hidden>
      <div className="skeleton aspect-[2/3] rounded-md" />
      <div className="skeleton mt-3 h-4 w-4/5 rounded-sm" />
      <div className="skeleton mt-2 h-4 w-2/5 rounded-sm" />
    </div>
  )
}
