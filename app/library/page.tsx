'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useMemo, useState } from 'react'
import { LayoutGroup, motion, Reorder } from 'motion/react'
import { ArrowDown, ArrowUp, GripVertical, Heart, Play, RefreshCw, RotateCcw, Star, Trash2 } from 'lucide-react'
import { PageTransition } from '@/components/shell/page-transition'
import { PegHoles } from '@/components/cel/motifs'
import { triggerCloudSyncNow } from '@/components/shell/firebase-sync'
import { isFirebaseConfigured } from '@/lib/firebase'
import { formatLabel, scoreLabel } from '@/lib/format'
import {
  type HistoryEntry,
  type LibraryStatus,
  type SavedAnime,
  useSyncStatus,
  useUserState,
  userActions,
} from '@/lib/user-store'
import { cn } from '@/lib/utils'

type TabKey = 'watching' | 'plan' | 'completed' | 'rewatched' | 'favorites' | 'history'

const TABS: { key: TabKey; label: string }[] = [
  { key: 'watching', label: 'Watching' },
  { key: 'plan', label: 'Plan to watch' },
  { key: 'completed', label: 'Completed' },
  { key: 'rewatched', label: 'Re-watched' },
  { key: 'favorites', label: 'Favorites' },
  { key: 'history', label: 'History' },
]

function formatDurationClock(seconds?: number): string {
  const s = Math.max(0, Math.floor(seconds || 0))
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${m}:${String(rem).padStart(2, '0')}`
}

function dayGroupLabel(ts: number) {
  const d = new Date(ts)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const itemDay = new Date(d)
  itemDay.setHours(0, 0, 0, 0)
  const diffDays = Math.round((today.getTime() - itemDay.getTime()) / 86_400_000)
  if (diffDays === 0) return 'Today'
  if (diffDays === 1) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
}

export default function LibraryPage() {
  const state = useUserState()
  const syncStatus = useSyncStatus()
  const [tab, setTab] = useState<TabKey>('watching')
  const allSaved = useMemo(() => Object.values(state.library), [state.library])

  const watching = useMemo(() => {
    const map = new Map<number, SavedAnime>()
    for (const a of allSaved) {
      if (a.status === 'watching') map.set(a.id, a)
    }
    // Safety net: include any in-progress anime not yet promoted in library
    for (const prog of Object.values(state.progress)) {
      if (!state.library[prog.animeId]) {
        map.set(prog.animeId, {
          id: prog.animeId,
          title: prog.title,
          native: null,
          cover: prog.cover ?? prog.thumbnail,
          banner: prog.banner ?? prog.thumbnail,
          color: prog.color,
          format: null,
          seasonYear: null,
          averageScore: null,
          episodes: prog.totalEpisodes ?? null,
          nextAiringEpisode: null,
          status: 'watching',
          rewatched: false,
          rewatchCount: 0,
          favorite: false,
          favoriteOrder: prog.updatedAt,
          watchedEpisodes: [],
          updatedAt: prog.updatedAt,
        })
      }
    }
    return [...map.values()].sort((a, b) => {
      const aTs = Math.max(a.updatedAt, state.progress[a.id]?.updatedAt ?? 0)
      const bTs = Math.max(b.updatedAt, state.progress[b.id]?.updatedAt ?? 0)
      return bTs - aTs
    })
  }, [allSaved, state.library, state.progress])
  const plan = useMemo(
    () => allSaved.filter((a) => a.status === 'plan').sort((a, b) => b.updatedAt - a.updatedAt),
    [allSaved],
  )
  const completed = useMemo(
    () => allSaved.filter((a) => a.status === 'completed').sort((a, b) => b.updatedAt - a.updatedAt),
    [allSaved],
  )
  const rewatched = useMemo(
    () => allSaved.filter((a) => Boolean(a.rewatched)).sort((a, b) => b.updatedAt - a.updatedAt),
    [allSaved],
  )
  const favorites = useMemo(
    () => allSaved.filter((a) => a.favorite).sort((a, b) => a.favoriteOrder - b.favoriteOrder),
    [allSaved],
  )

  const groupedHistory = useMemo(() => {
    const groups = new Map<string, HistoryEntry[]>()
    for (const h of state.history) {
      const label = dayGroupLabel(h.watchedAt)
      const list = groups.get(label) ?? []
      list.push(h)
      groups.set(label, list)
    }
    return [...groups.entries()]
  }, [state.history])

  const moveFavorite = (id: number, delta: -1 | 1) => {
    const ids = favorites.map((f) => f.id)
    const idx = ids.indexOf(id)
    const target = idx + delta
    if (idx < 0 || target < 0 || target >= ids.length) return
    ;[ids[idx], ids[target]] = [ids[target], ids[idx]]
    userActions.reorderFavorites(ids)
  }

  return (
    <PageTransition>
      <div className="mx-auto flex max-w-[1536px] flex-col gap-8 px-4 pt-24 md:px-8 lg:pt-28">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <p className="font-condensed text-sm uppercase tracking-wide text-graphite">Binder</p>
            <h1 className="font-expanded text-3xl font-extrabold text-balance md:text-5xl">Your light table</h1>
          </div>
          {isFirebaseConfigured && state.user.uid ? (
            <button
              type="button"
              disabled={syncStatus.state === 'syncing'}
              onClick={() => void triggerCloudSyncNow()}
              className="press flex h-10 items-center gap-2 rounded-md border border-rule bg-ink-1 px-3.5 text-sm text-paper hover:border-blueline disabled:opacity-60"
            >
              <RefreshCw
                className={cn('size-3.5 text-blueline', syncStatus.state === 'syncing' && 'animate-spin')}
                aria-hidden
              />
              <span>
                {syncStatus.state === 'syncing'
                  ? 'Syncing...'
                  : syncStatus.state === 'error'
                    ? 'Retry sync'
                    : 'Sync cloud'}
              </span>
            </button>
          ) : null}
        </header>

        <LayoutGroup id="library-tabs">
          <div role="tablist" aria-label="Library sections" className="rail -mx-4 gap-1 px-4 md:mx-0 md:px-0">
            <div className="flex shrink-0 gap-1 rounded-lg border border-rule bg-ink-1 p-1">
              {TABS.map((t) => {
                const selected = tab === t.key
                return (
                  <button
                    key={t.key}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setTab(t.key)}
                    className={cn(
                      'press relative h-10 whitespace-nowrap rounded-md px-4 text-sm transition-colors',
                      selected ? 'text-ink-0' : 'text-graphite hover:text-paper',
                    )}
                  >
                    {selected ? (
                      <motion.span
                        layoutId="library-tab"
                        className="absolute inset-0 rounded-md bg-paper"
                        transition={{ type: 'spring', stiffness: 480, damping: 38 }}
                      />
                    ) : null}
                    <span className="relative">{t.label}</span>
                  </button>
                )
              })}
            </div>
          </div>
        </LayoutGroup>

        {tab === 'watching' ? (
          watching.length === 0 ? (
            <EmptyBinder label="Nothing in Watching yet." />
          ) : (
            <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {watching.map((item) => {
                const prog = state.progress[item.id]
                const ep = prog?.episode ?? (item.watchedEpisodes[item.watchedEpisodes.length - 1] ?? 0) + 1
                const pct =
                  prog && prog.duration > 0
                    ? Math.min(100, Math.max(4, (prog.currentTime / prog.duration) * 100))
                    : item.episodes
                      ? Math.min(100, (item.watchedEpisodes.length / item.episodes) * 100)
                      : 0
                const thumb = prog?.thumbnail ?? item.banner ?? item.cover
                return (
                  <li key={item.id} className="flex flex-col gap-3 rounded-lg border border-rule bg-ink-1 p-3">
                    <Link href={`/watch/${item.id}/${Math.max(1, ep)}`} prefetch={false} className="press group relative aspect-video overflow-hidden rounded-md bg-ink-0">
                      {thumb ? <Image src={thumb} alt={item.title} fill sizes="(min-width: 1024px) 33vw, 100vw" className="object-cover" /> : null}
                      {item.rewatched ? (
                        <span className="absolute left-2 top-2 flex items-center gap-1 rounded bg-blueline px-2 py-0.5 font-condensed text-xs uppercase text-[var(--on-blueline)]">
                          <RotateCcw className="size-3" aria-hidden />
                          {item.rewatchCount && item.rewatchCount > 1 ? `Rewatch ×${item.rewatchCount}` : 'Re-watching'}
                        </span>
                      ) : null}
                      <span className="absolute right-2 top-2 rounded bg-ink-0/85 px-2 py-0.5 font-condensed text-sm text-paper tabular">
                        {`EP ${Math.max(1, ep)}`}
                      </span>
                      <span className="absolute inset-x-0 bottom-0 h-1 bg-ink-0/80">
                        <span className="block h-full bg-blueline" style={{ width: `${pct}%` }} />
                      </span>
                    </Link>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <Link href={`/anime/${item.id}`} prefetch={false} className="line-clamp-1 font-medium text-paper hover:text-blueline">
                          {item.title}
                        </Link>
                        <p className="text-sm text-graphite tabular">
                          {`${item.watchedEpisodes.length}${item.episodes ? ` / ${item.episodes}` : ''} watched`}
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <Link
                          href={`/watch/${item.id}/${Math.max(1, ep)}`}
                          aria-label={`Watch ${item.title}`}
                          className="press flex size-10 items-center justify-center rounded-md bg-blueline text-[var(--on-blueline)]"
                        >
                          <Play className="size-4 fill-current" aria-hidden />
                        </Link>
                        <button
                          type="button"
                          onClick={() => userActions.removeFromLibrary(item.id)}
                          aria-label={`Remove ${item.title}`}
                          className="press flex size-10 items-center justify-center rounded-md text-graphite hover:text-paper"
                        >
                          <Trash2 className="size-4" aria-hidden />
                        </button>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )
        ) : null}

        {tab === 'plan' || tab === 'completed' ? (
          <SavedGrid
            items={tab === 'plan' ? plan : completed}
            emptyLabel={tab === 'plan' ? 'Your Plan to watch shelf is empty.' : 'No completed anime yet.'}
            status={tab}
          />
        ) : null}

        {tab === 'rewatched' ? (
          <SavedGrid
            items={rewatched}
            emptyLabel="Anime you re-watch after completing will appear here."
            status="watching"
            showRewatchBadge
          />
        ) : null}

        {tab === 'favorites' ? (
          favorites.length === 0 ? (
            <EmptyBinder label="Star a show from its detail page to pin it here." />
          ) : (
            <div className="flex flex-col gap-3">
              <p className="text-sm text-graphite">Drag cards on desktop or use arrows on touch to reorder.</p>
              <Reorder.Group
                axis="y"
                values={favorites}
                onReorder={(next) => userActions.reorderFavorites(next.map((x) => x.id))}
                className="flex flex-col gap-3"
              >
                {favorites.map((item, idx) => (
                  <Reorder.Item
                    key={item.id}
                    value={item}
                    className="flex items-center gap-4 rounded-lg border border-rule bg-ink-1 p-3"
                  >
                    <span className="hidden cursor-grab text-graphite lg:flex" aria-hidden>
                      <GripVertical className="size-5" />
                    </span>
                    <span className="w-6 font-display text-lg font-bold text-blueline tabular">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <Link href={`/anime/${item.id}`} prefetch={false} className="relative aspect-[2/3] w-12 shrink-0 overflow-hidden rounded bg-ink-0">
                      {item.cover ? <Image src={item.cover} alt={item.title} fill sizes="48px" className="object-cover" /> : null}
                    </Link>
                    <div className="min-w-0 flex-1">
                      <Link href={`/anime/${item.id}`} prefetch={false} className="line-clamp-1 font-medium text-paper hover:text-blueline">
                        {item.title}
                      </Link>
                      <p className="text-sm text-graphite tabular">
                        {[formatLabel(item.format), item.seasonYear].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => moveFavorite(item.id, -1)}
                        disabled={idx === 0}
                        aria-label={`Move ${item.title} up`}
                        className="press flex size-10 items-center justify-center rounded-md border border-rule text-graphite hover:text-paper disabled:opacity-30"
                      >
                        <ArrowUp className="size-4" aria-hidden />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveFavorite(item.id, 1)}
                        disabled={idx === favorites.length - 1}
                        aria-label={`Move ${item.title} down`}
                        className="press flex size-10 items-center justify-center rounded-md border border-rule text-graphite hover:text-paper disabled:opacity-30"
                      >
                        <ArrowDown className="size-4" aria-hidden />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          userActions.reorderFavorites(favorites.filter((f) => f.id !== item.id).map((f) => f.id))
                        }
                        aria-label={`Unfavorite ${item.title}`}
                        className="press flex size-10 items-center justify-center rounded-md text-blueline hover:bg-ink-0/60"
                      >
                        <Heart className="size-4 fill-current" aria-hidden />
                      </button>
                    </div>
                  </Reorder.Item>
                ))}
              </Reorder.Group>
            </div>
          )
        ) : null}

        {tab === 'history' ? (
          groupedHistory.length === 0 ? (
            <EmptyBinder label="Episodes you watch appear here by day." />
          ) : (
            <div className="flex flex-col gap-6">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => userActions.clearAllHistory()}
                  className="press text-sm text-graphite hover:text-paper"
                >
                  Clear all history
                </button>
              </div>
              {groupedHistory.map(([day, list]) => (
                <section key={day} className="flex flex-col gap-3">
                  <h2 className="font-condensed text-sm uppercase tracking-wide text-graphite">{day}</h2>
                  <ul className="divide-y divide-rule rounded-lg border border-rule bg-ink-1">
                    {list.map((h) => (
                      <li key={h.key} className="flex items-center gap-3 p-3">
                        <Link href={`/watch/${h.animeId}/${h.episode}`} prefetch={false} className="relative aspect-video w-24 shrink-0 overflow-hidden rounded bg-ink-0">
                          {h.thumbnail ? <Image src={h.thumbnail} alt="" fill sizes="96px" className="object-cover" /> : null}
                        </Link>
                        <Link href={`/watch/${h.animeId}/${h.episode}`} prefetch={false} className="min-w-0 flex-1">
                          <p className="truncate font-medium text-paper hover:text-blueline">{h.title}</p>
                          <p className="text-sm text-graphite tabular">
                            {[
                              `EP ${h.episode}`,
                              h.episodeTitle || null,
                              h.watchTime && h.duration
                                ? `${formatDurationClock(h.watchTime)} / ${formatDurationClock(h.duration)}`
                                : null,
                              h.progress !== undefined && h.progress > 0 ? `${h.progress}%` : null,
                              h.category ? h.category.toUpperCase() : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </Link>
                        <button
                          type="button"
                          onClick={() => userActions.clearHistoryItem(h.key)}
                          className="press h-9 rounded-md px-3 text-sm text-graphite hover:text-paper"
                        >
                          Clear
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )
        ) : null}
      </div>
    </PageTransition>
  )
}

function SavedGrid({
  items,
  emptyLabel,
  status,
  showRewatchBadge = false,
}: {
  items: SavedAnime[]
  emptyLabel: string
  status: LibraryStatus
  showRewatchBadge?: boolean
}) {
  if (items.length === 0) return <EmptyBinder label={emptyLabel} />
  return (
    <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-5 lg:gap-x-6 2xl:grid-cols-6">
      {items.map((item) => {
        const score = scoreLabel(item.averageScore)
        return (
          <li key={item.id} className="flex flex-col gap-2">
            <Link href={`/anime/${item.id}`} prefetch={false} className="group press flex flex-col">
              <div
                className="relative aspect-[2/3] overflow-hidden rounded-md bg-ink-1"
                style={{ boxShadow: `inset 0 1px 0 ${item.color ?? '#8a94a3'}66` }}
              >
                {item.cover ? (
                  <Image src={item.cover} alt={`${item.title} poster`} fill sizes="(min-width: 1280px) 16vw, 45vw" className="object-cover" />
                ) : null}
                {showRewatchBadge && item.rewatched ? (
                  <span className="absolute left-2 top-2 flex items-center gap-1 rounded bg-blueline px-2 py-0.5 font-condensed text-xs uppercase text-[var(--on-blueline)]">
                    <RotateCcw className="size-3" aria-hidden />
                    {item.rewatchCount && item.rewatchCount > 1 ? `×${item.rewatchCount}` : 'Re-watched'}
                  </span>
                ) : null}
              </div>
              <h3 className="mt-3 line-clamp-2 text-sm font-medium text-paper">{item.title}</h3>
              <p className="mt-1 flex items-center gap-2 text-sm text-graphite tabular">
                {score ? (
                  <span className="flex items-center gap-1 text-paper">
                    <Star className="size-3.5 fill-current" aria-hidden />
                    {score}
                  </span>
                ) : null}
                {formatLabel(item.format) ? <span>{formatLabel(item.format)}</span> : null}
              </p>
            </Link>
            <div className="flex items-center justify-between gap-2 pt-1">
              <Link
                href={status === 'completed' ? `/anime/${item.id}` : `/watch/${item.id}/1`}
                className="text-sm text-blueline hover:underline"
              >
                {status === 'completed' ? 'View' : 'Start EP 1'}
              </Link>
              <button
                type="button"
                onClick={() => userActions.removeFromLibrary(item.id)}
                className="text-sm text-graphite hover:text-paper"
              >
                Remove
              </button>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function EmptyBinder({ label }: { label: string }) {
  return (
    <div className="flex flex-col items-center gap-5 py-16 text-center">
      <div className="relative flex aspect-[4/3] w-64 items-center justify-center rounded-lg border border-rule bg-ink-1">
        <PegHoles className="absolute left-1/2 top-3 -translate-x-1/2" />
        <span className="font-condensed text-sm uppercase tracking-wide text-graphite">Empty cel</span>
      </div>
      <p className="text-base text-paper">{label}</p>
      <Link href="/browse" className="press flex h-11 items-center rounded-md bg-blueline px-5 font-medium text-[var(--on-blueline)]">
        Browse anime
      </Link>
    </div>
  )
}
