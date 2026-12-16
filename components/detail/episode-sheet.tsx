'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { LayoutGroup, motion } from 'motion/react'
import { Check, LayoutGrid, Rows3 } from 'lucide-react'
import type { Episode, Media } from '@/lib/types'
import { useUserState, userActions } from '@/lib/user-store'
import { cn } from '@/lib/utils'

const RANGE = 100
const dateFmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

function PegCell({ state }: { state: 'watched' | 'latest' | 'aired' | 'upcoming' }) {
  return (
    <span
      aria-hidden
      className={cn(
        'block h-2.5 w-6 rounded-full shadow-[inset_0_1px_2px_rgb(0_0_0/0.7),0_0_0_1px_var(--rule)]',
        state === 'watched' || state === 'latest' ? 'bg-blueline' : state === 'aired' ? 'bg-paper/70' : 'bg-ink-0',
      )}
    />
  )
}

export function EpisodeSheet({
  animeId,
  media,
  episodes,
  duration,
  fallbackThumb,
  compact = false,
  current,
}: {
  animeId: number
  media?: Media
  episodes: Episode[]
  duration: number | null
  fallbackThumb: string | null
  compact?: boolean
  current?: number
}) {
  const userState = useUserState()
  const watchedSet = useMemo(() => new Set(userState.library[animeId]?.watchedEpisodes ?? []), [userState.library, animeId])
  const latest = useMemo(() => [...episodes].reverse().find((e) => e.aired)?.number ?? null, [episodes])
  const upNext = useMemo(() => {
    if (current) return current
    const firstUnwatched = episodes.find((e) => e.aired && !watchedSet.has(e.number))?.number
    return firstUnwatched ?? latest ?? 1
  }, [current, episodes, latest, watchedSet])

  const [range, setRange] = useState(Math.floor((upNext - 1) / RANGE))
  const [view, setView] = useState<'sheet' | 'grid'>('sheet')
  const [jump, setJump] = useState('')
  const ranges = Math.ceil(episodes.length / RANGE)
  const shown = episodes.slice(range * RANGE, range * RANGE + RANGE)
  const listRef = useRef<HTMLOListElement>(null)

  useEffect(() => {
    if (!compact || !current) return
    const el = document.getElementById(`ep-${animeId}-${current}`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [animeId, compact, current])

  const doJump = (value: string) => {
    const n = Number(value)
    if (!Number.isInteger(n) || n < 1 || n > episodes.length) return
    setRange(Math.floor((n - 1) / RANGE))
    requestAnimationFrame(() => {
      document.getElementById(`ep-${animeId}-${n}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    })
  }

  if (!episodes.length) {
    return <p className="rounded-lg border border-rule bg-ink-1 p-6 text-graphite">No episodes listed yet. Check back once it starts airing.</p>
  }

  return (
    <div className="flex flex-col gap-4">
      {!compact ? (
        <div className="flex flex-wrap items-center gap-3">
          {ranges > 1 ? (
            <div className="rail -mx-4 flex-1 gap-2 px-4 md:mx-0 md:px-0">
              {Array.from({ length: ranges }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setRange(i)}
                  aria-pressed={range === i}
                  className={cn(
                    'press h-10 shrink-0 rounded-full border px-4 text-sm tabular',
                    range === i ? 'border-blueline bg-blueline/15 text-paper' : 'border-rule text-graphite hover:text-paper',
                  )}
                >
                  {`${i * RANGE + 1}-${Math.min((i + 1) * RANGE, episodes.length)}`}
                </button>
              ))}
            </div>
          ) : (
            <p className="flex-1 text-sm text-graphite tabular">{`${episodes.length} episodes`}</p>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              doJump(jump)
            }}
            className="flex items-center gap-2"
          >
            <label htmlFor={`jump-${animeId}`} className="sr-only">
              Jump to episode
            </label>
            <input
              id={`jump-${animeId}`}
              inputMode="numeric"
              pattern="[0-9]*"
              value={jump}
              onChange={(e) => setJump(e.target.value.replace(/\D/g, ''))}
              placeholder="Jump to episode"
              className="h-10 w-36 rounded-md border border-rule bg-ink-1 px-3 text-base text-paper placeholder:text-graphite focus:border-blueline focus:outline-none tabular"
            />
          </form>
          <div className="flex rounded-md border border-rule p-0.5" role="group" aria-label="View">
            {(['sheet', 'grid'] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                aria-pressed={view === v}
                aria-label={v === 'sheet' ? 'Sheet view' : 'Grid view'}
                className={cn('press flex size-9 items-center justify-center rounded-sm', view === v ? 'bg-paper text-ink-0' : 'text-graphite')}
              >
                {v === 'sheet' ? <Rows3 className="size-4" aria-hidden /> : <LayoutGrid className="size-4" aria-hidden />}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <LayoutGroup>
        {view === 'sheet' || compact ? (
          <div className="overflow-hidden rounded-lg border border-rule">
            {!compact ? (
              <div className="hidden grid-cols-[4.5rem_1fr_8rem_5rem_4.5rem_6rem] border-b border-rule bg-ink-1 px-4 py-2 font-condensed text-sm uppercase tracking-wide text-graphite md:grid">
                <span>EP</span>
                <span>Title</span>
                <span>Aired</span>
                <span>Length</span>
                <span>Type</span>
                <span>Watched</span>
              </div>
            ) : null}
            <ol ref={listRef}>
              {shown.map((ep) => {
                const isWatched = watchedSet.has(ep.number)
                const isCurrent = current === ep.number
                const isUpNext = !compact && ep.number === upNext && ep.aired
                const highlight = compact ? isCurrent : isUpNext
                const state = isWatched ? 'watched' : ep.number === latest ? 'latest' : ep.aired ? 'aired' : 'upcoming'
                const isRecap = Boolean(ep.title && /recap|summary|special/i.test(ep.title))
                const row = (
                  <>
                    <span className="font-display text-lg font-bold text-paper tabular">{String(ep.number).padStart(2, '0')}</span>
                    <span className="flex min-w-0 flex-col gap-0.5 py-1">
                      <span className="truncate text-sm font-medium text-paper">{ep.title ?? `Episode ${ep.number}`}</span>
                      {!compact && ep.brief ? (
                        <span className="line-clamp-2 text-xs leading-relaxed text-graphite">{ep.brief}</span>
                      ) : null}
                      {highlight ? (
                        <span className="text-xs font-medium text-blueline">{compact ? 'Now playing' : 'Up next'}</span>
                      ) : null}
                    </span>
                    {!compact ? (
                      <>
                        <span className="hidden text-sm text-graphite tabular md:block">{ep.airedAt ? dateFmt.format(ep.airedAt * 1000) : ''}</span>
                        <span className="hidden text-sm text-graphite tabular md:block">{duration ? `${duration}m` : ''}</span>
                        <span className="hidden text-sm text-graphite md:block">
                          {isRecap ? <span className="rounded border border-rule px-1.5 py-0.5 text-sm">Filler</span> : 'Canon'}
                        </span>
                      </>
                    ) : null}
                    <span className="flex items-center justify-end gap-2 md:justify-start">
                      {!compact && media && ep.aired ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            userActions.toggleEpisodeWatched(media, ep.number)
                          }}
                          aria-label={isWatched ? `Mark episode ${ep.number} unwatched` : `Mark episode ${ep.number} watched`}
                          aria-pressed={isWatched}
                          className="press flex size-9 items-center justify-center rounded-md hover:bg-ink-0/60"
                        >
                          {isWatched ? <Check className="size-4 text-blueline" aria-hidden /> : <PegCell state={state} />}
                        </button>
                      ) : (
                        <PegCell state={state} />
                      )}
                      <span className="sr-only">
                        {isWatched ? 'Watched' : state === 'upcoming' ? 'Not aired' : 'Aired'}
                      </span>
                    </span>
                  </>
                )
                const cls = cn(
                  'grid min-h-16 items-center gap-4 border-b border-rule px-4 last:border-b-0 md:min-h-14',
                  compact ? 'grid-cols-[3rem_1fr_2rem]' : 'grid-cols-[3rem_1fr_2.5rem] md:grid-cols-[4.5rem_1fr_8rem_5rem_4.5rem_6rem]',
                  ep.number % 2 === 0 && 'bg-ink-1/60',
                  highlight && 'border-l-2 border-l-blueline bg-blueline/10',
                )
                return (
                  <motion.li layout="position" key={ep.number} id={`ep-${animeId}-${ep.number}`}>
                    {ep.aired ? (
                      <Link
                        href={`/watch/${animeId}/${ep.number}`}
                        prefetch={false}
                        aria-current={isCurrent ? 'page' : undefined}
                        className={cn(cls, 'transition-colors hover:bg-ink-1')}
                      >
                        {row}
                      </Link>
                    ) : (
                      <div className={cn(cls, 'opacity-60')}>{row}</div>
                    )}
                  </motion.li>
                )
              })}
            </ol>
          </div>
        ) : (
          <ol className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {shown.map((ep) => (
              <motion.li layout="position" key={ep.number} id={`ep-${animeId}-${ep.number}`}>
                <Link
                  href={ep.aired ? `/watch/${animeId}/${ep.number}` : '#'}
                  prefetch={false}
                  aria-disabled={!ep.aired}
                  className={cn('press group flex flex-col gap-2', !ep.aired && 'pointer-events-none opacity-60')}
                >
                  <span className="relative aspect-video overflow-hidden rounded-md bg-ink-1">
                    {ep.thumbnail || fallbackThumb ? (
                      <Image
                        src={ep.thumbnail ?? fallbackThumb!}
                        alt=""
                        fill
                        sizes="(min-width: 1024px) 25vw, 50vw"
                        className={cn('object-cover', !ep.thumbnail && 'opacity-50')}
                      />
                    ) : null}
                    <span className="absolute left-2 top-2 rounded-sm bg-ink-0/85 px-2 font-display text-sm font-bold tabular">
                      {`EP ${ep.number}`}
                    </span>
                  </span>
                  <span className="line-clamp-2 text-sm text-paper">{ep.title ?? `Episode ${ep.number}`}</span>
                </Link>
              </motion.li>
            ))}
          </ol>
        )}
      </LayoutGroup>
    </div>
  )
}
