'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useState } from 'react'
import { Check, MoreHorizontal, Play, Trash2, X } from 'lucide-react'
import { SectionHeading } from '@/components/cel/motifs'
import { isPlaceholderTitle } from '@/lib/history-sync'
import { useUserState, userActions, type WatchProgress } from '@/lib/user-store'

function formatLeft(current: number, duration: number) {
  const left = Math.max(0, Math.round(duration - current))
  const m = Math.floor(left / 60)
  const s = left % 60
  return `${m}:${String(s).padStart(2, '0')} left`
}

export function ContinueWatchingRail() {
  const state = useUserState()
  const [menuId, setMenuId] = useState<number | null>(null)
  const items = Object.values(state.progress).sort((a, b) => b.updatedAt - a.updatedAt)

  if (!state.signedIn && items.length === 0) return null
  if (items.length === 0) return null

  return (
    <section aria-labelledby="continue-title" className="flex flex-col gap-6">
      <SectionHeading
        id="continue-title"
        eyebrow="Resume"
        title="Continue watching"
        action={
          <Link href="/library" className="text-sm text-graphite hover:text-paper">
            Open library
          </Link>
        }
      />
      <ul className="rail -mx-4 gap-4 px-4 md:mx-0 md:px-0">
        {items.map((item) => {
          const libTitle = state.library[item.animeId]?.title
          const histTitle = state.history.find((h) => h.animeId === item.animeId && !isPlaceholderTitle(h.title))?.title
          const resolvedTitle = !isPlaceholderTitle(item.title)
            ? item.title
            : libTitle && !isPlaceholderTitle(libTitle)
              ? libTitle
              : histTitle || item.title
          return (
            <ContinueCard
              key={item.animeId}
              item={resolvedTitle === item.title ? item : { ...item, title: resolvedTitle }}
              menuOpen={menuId === item.animeId}
              onToggleMenu={() => setMenuId((id) => (id === item.animeId ? null : item.animeId))}
              onCloseMenu={() => setMenuId(null)}
            />
          )
        })}
      </ul>
    </section>
  )
}

function ContinueCard({
  item,
  menuOpen,
  onToggleMenu,
  onCloseMenu,
}: {
  item: WatchProgress
  menuOpen: boolean
  onToggleMenu: () => void
  onCloseMenu: () => void
}) {
  const pct = item.duration > 0 ? Math.min(100, Math.max(3, (item.currentTime / item.duration) * 100)) : 12
  const thumb = item.thumbnail ?? item.cover

  return (
    <li className="group relative w-72 shrink-0 sm:w-80">
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          onCloseMenu()
          userActions.removeProgress(item.animeId)
        }}
        aria-label={`Remove ${item.title} from continue watching`}
        title="Remove from continue watching"
        className="press absolute right-2 top-2 z-10 flex size-8 items-center justify-center rounded-full border border-rule/80 bg-ink-0/85 text-paper/85 backdrop-blur-sm transition-[opacity,color,border-color,background-color] duration-150 hover:border-paper/70 hover:bg-ink-0 hover:text-paper focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
      >
        <X className="size-4" aria-hidden />
      </button>
      <Link href={`/watch/${item.animeId}/${item.episode}`} prefetch={false} className="press flex flex-col gap-2">
        <div className="relative aspect-video overflow-hidden rounded-md border border-rule bg-ink-1">
          {thumb ? (
            <Image src={thumb} alt={`${item.title} episode ${item.episode}`} fill sizes="320px" className="object-cover" />
          ) : null}
          <div
            className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-200 group-hover:opacity-100"
            style={{ backgroundColor: 'color-mix(in oklab, var(--ink-0) 45%, transparent)' }}
          >
            <span className="flex size-11 items-center justify-center rounded-full bg-blueline text-[var(--on-blueline)]">
              <Play className="ml-0.5 size-5 fill-current" aria-hidden />
            </span>
          </div>
          <div className="absolute inset-x-0 bottom-0 h-1 bg-ink-0/80">
            <span className="block h-full bg-blueline" style={{ width: `${pct}%` }} />
          </div>
        </div>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-sm font-medium text-paper">{item.title}</h3>
            <p className="text-sm text-graphite tabular">{`EP ${item.episode} · ${formatLeft(item.currentTime, item.duration)}`}</p>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              onToggleMenu()
            }}
            aria-label={`Options for ${item.title}`}
            className="press flex size-10 shrink-0 items-center justify-center rounded-md text-graphite hover:text-paper"
          >
            <MoreHorizontal className="size-4" aria-hidden />
          </button>
        </div>
      </Link>

      {menuOpen ? (
        <div className="acetate absolute right-0 top-[calc(100%-2.5rem)] z-20 flex w-44 flex-col rounded-lg border border-rule p-1">
          <button
            type="button"
            onClick={() => {
              userActions.markProgressWatched(item.animeId, item.episode)
              onCloseMenu()
            }}
            className="press flex h-10 items-center gap-2 rounded-md px-2.5 text-sm text-paper hover:bg-ink-0/60"
          >
            <Check className="size-4 text-blueline" aria-hidden />
            Mark watched
          </button>
          <button
            type="button"
            onClick={() => {
              userActions.removeProgress(item.animeId)
              onCloseMenu()
            }}
            className="press flex h-10 items-center gap-2 rounded-md px-2.5 text-sm text-graphite hover:bg-ink-0/60 hover:text-paper"
          >
            <Trash2 className="size-4" aria-hidden />
            Remove
          </button>
        </div>
      ) : null}
    </li>
  )
}
