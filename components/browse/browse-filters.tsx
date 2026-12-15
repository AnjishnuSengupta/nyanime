'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState, useTransition } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Search, SlidersHorizontal, Sparkles, X } from 'lucide-react'
import { cn } from '@/lib/utils'

const MOOD_PRESETS: ReadonlyArray<{
  id: string
  label: string
  patch: Record<string, string | null>
}> = [
  {
    id: 'cozy',
    label: 'Cozy Night',
    patch: { genre: 'Slice of Life', sort: 'SCORE_DESC', score: '7', year: null, season: null, format: null, status: null },
  },
  {
    id: 'sakuga',
    label: 'Pure Sakuga',
    patch: { genre: 'Action', sort: 'POPULARITY_DESC', format: 'TV', score: null, year: null, season: null, status: null },
  },
  {
    id: 'mind',
    label: 'Mind-Bending',
    patch: { genre: 'Psychological,Mystery', sort: 'SCORE_DESC', score: '8', year: null, season: null, format: null, status: null },
  },
  {
    id: 'movies',
    label: 'Top Movies',
    patch: { format: 'MOVIE', sort: 'SCORE_DESC', genre: null, year: null, season: null, status: null, score: null },
  },
  {
    id: 'airing',
    label: 'Airing Hot',
    patch: { status: 'RELEASING', sort: 'TRENDING_DESC', genre: null, year: null, season: null, format: null, score: null },
  },
]
import { lenisRef } from '@/components/shell/smooth-scroll'

type Option = { value: string; label: string }

const SEASONS: Option[] = ['WINTER', 'SPRING', 'SUMMER', 'FALL'].map((s) => ({ value: s, label: s[0] + s.slice(1).toLowerCase() }))
const FORMATS: Option[] = [
  { value: 'TV', label: 'TV' },
  { value: 'MOVIE', label: 'Movie' },
  { value: 'ONA', label: 'ONA' },
  { value: 'OVA', label: 'OVA' },
  { value: 'SPECIAL', label: 'Special' },
  { value: 'TV_SHORT', label: 'TV Short' },
]
const STATUSES: Option[] = [
  { value: 'RELEASING', label: 'Airing' },
  { value: 'FINISHED', label: 'Finished' },
  { value: 'NOT_YET_RELEASED', label: 'Upcoming' },
]

export function BrowseFilters({
  genres,
  sorts,
  total,
}: {
  genres: string[]
  sorts: Option[]
  total: number
}) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const [pending, startTransition] = useTransition()
  const [sheet, setSheet] = useState(false)
  const [q, setQ] = useState(params.get('q') ?? '')
  const paramsScore = Number(params.get('score')) || 0
  const [scoreDraft, setScoreDraft] = useState(paramsScore)
  const scoreTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  const selectedGenres = params.get('genre')?.split(',').filter(Boolean) ?? []
  const years = Array.from({ length: 30 }, (_, i) => String(new Date().getFullYear() + 1 - i))

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString())
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    next.delete('page')
    startTransition(() => router.replace(`${pathname}?${next.toString()}`, { scroll: false }))
  }

  useEffect(() => {
    const current = params.get('q') ?? ''
    if (q.trim() === current) return
    const t = setTimeout(() => update({ q: q.trim() || null }), 350)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  useEffect(() => {
    setScoreDraft(paramsScore)
  }, [paramsScore])

  useEffect(() => {
    return () => {
      if (scoreTimerRef.current) clearTimeout(scoreTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (sheet) lenisRef.current?.stop()
    else lenisRef.current?.start()
  }, [sheet])

  const toggleGenre = (g: string) => {
    const next = selectedGenres.includes(g) ? selectedGenres.filter((x) => x !== g) : [...selectedGenres, g]
    update({ genre: next.join(',') || null })
  }

  const activeCount =
    selectedGenres.length + ['year', 'season', 'format', 'status', 'score'].filter((k) => params.get(k)).length

  const controls = (
    <div className="flex flex-col gap-6">
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-3 font-condensed text-sm uppercase tracking-wide text-graphite">Genres</legend>
        <div className="flex flex-wrap gap-2">
          {genres.map((g) => {
            const on = selectedGenres.includes(g)
            return (
              <button
                key={g}
                type="button"
                aria-pressed={on}
                onClick={() => toggleGenre(g)}
                className={cn(
                  'press h-9 rounded-full border px-3 text-sm transition-colors',
                  on ? 'border-blueline bg-blueline/15 text-paper' : 'border-rule text-graphite hover:text-paper',
                )}
              >
                {g}
              </button>
            )
          })}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Select label="Year" value={params.get('year') ?? ''} onChange={(v) => update({ year: v || null })} options={years.map((y) => ({ value: y, label: y }))} />
        <Select label="Season" value={params.get('season') ?? ''} onChange={(v) => update({ season: v || null })} options={SEASONS} />
        <Select label="Format" value={params.get('format') ?? ''} onChange={(v) => update({ format: v || null })} options={FORMATS} />
        <Select label="Status" value={params.get('status') ?? ''} onChange={(v) => update({ status: v || null })} options={STATUSES} />
        <label className="col-span-2 flex flex-col gap-1.5 lg:col-span-1">
          <span className="flex items-center justify-between font-condensed text-sm uppercase tracking-wide text-graphite">
            <span>Min score</span>
            <span className="text-paper tabular">{scoreDraft >= 5 ? `${scoreDraft}.0+` : 'Any'}</span>
          </span>
          <div className="flex h-12 items-center rounded-md border border-rule bg-ink-1 px-3">
            <input
              type="range"
              min={4}
              max={9}
              step={1}
              value={scoreDraft >= 5 ? scoreDraft : 4}
              onChange={(e) => {
                const v = Number(e.target.value)
                const next = v <= 4 ? 0 : v
                setScoreDraft(next)
                if (scoreTimerRef.current) clearTimeout(scoreTimerRef.current)
                scoreTimerRef.current = setTimeout(() => {
                  update({ score: next >= 5 ? String(next) : null })
                }, 250)
              }}
              aria-label="Minimum score"
              className="w-full accent-[var(--blueline)]"
            />
          </div>
        </label>
      </div>
      {activeCount > 0 ? (
        <button
          type="button"
          onClick={() => {
            if (scoreTimerRef.current) clearTimeout(scoreTimerRef.current)
            setScoreDraft(0)
            update({ genre: null, year: null, season: null, format: null, status: null, score: null })
          }}
          className="w-fit text-sm text-blueline hover:text-paper"
        >
          Reset filters
        </button>
      ) : null}
    </div>
  )

  return (
    <>
      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <label className="relative flex-1">
          <span className="sr-only">Search titles</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-graphite" aria-hidden />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search titles"
            enterKeyHint="search"
            className="h-12 w-full rounded-md border border-rule bg-ink-1 pl-10 pr-3 text-base text-paper placeholder:text-graphite focus:border-blueline focus:outline-none"
          />
        </label>
        <div className="flex gap-3">
          <Select
            label="Sort"
            hideLabel
            value={params.get('sort') ?? ''}
            onChange={(v) => update({ sort: v || null })}
            options={sorts}
            placeholder={params.get('q') ? 'Best match' : 'Trending'}
          />
          <button
            type="button"
            onClick={() => setSheet(true)}
            className="press flex h-12 items-center gap-2 rounded-md border border-rule px-4 text-sm text-paper lg:hidden"
          >
            <SlidersHorizontal className="size-4" aria-hidden />
            Filters
            {activeCount ? <span className="rounded-full bg-blueline px-1.5 text-sm text-[var(--on-blueline)] tabular">{activeCount}</span> : null}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2" aria-label="Quick mood presets">
        <span className="inline-flex items-center gap-1 font-condensed text-xs uppercase tracking-wider text-graphite">
          <Sparkles className="size-3.5 text-blueline" aria-hidden />
          Moods
        </span>
        {MOOD_PRESETS.map((preset) => {
          const isMatch = Object.entries(preset.patch).every(([k, v]) => (params.get(k) ?? null) === v)
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                if (scoreTimerRef.current) clearTimeout(scoreTimerRef.current)
                if (isMatch) {
                  setScoreDraft(0)
                  update({ genre: null, year: null, season: null, format: null, status: null, score: null, sort: null })
                } else {
                  setScoreDraft(preset.patch.score ? Number(preset.patch.score) : 0)
                  update(preset.patch)
                }
              }}
              aria-pressed={isMatch}
              className={cn(
                'press h-8 rounded-full border px-3 text-xs font-medium transition-colors',
                isMatch
                  ? 'border-blueline bg-blueline/18 text-paper'
                  : 'border-rule bg-ink-1 text-graphite hover:border-paper/40 hover:text-paper'
              )}
            >
              {preset.label}
            </button>
          )
        })}
      </div>

      <div className="hidden lg:block">{controls}</div>

      <div aria-live="polite" className="flex h-1 overflow-hidden rounded-full">
        {pending ? <span className="h-full w-1/3 animate-pulse rounded-full bg-blueline" /> : null}
      </div>

      <AnimatePresence>
        {sheet ? (
          <motion.div
            className="fixed inset-0 z-[60] bg-ink-0/70 lg:hidden"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSheet(false)}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Filters"
              data-lenis-prevent
              onClick={(e) => e.stopPropagation()}
              drag="y"
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={{ top: 0, bottom: 0.6 }}
              onDragEnd={(_, info) => {
                if (info.offset.y > 120 || info.velocity.y > 600) setSheet(false)
              }}
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 380, damping: 40 }}
              className="absolute inset-x-0 bottom-0 flex max-h-[88dvh] flex-col rounded-t-2xl border-t border-rule bg-ink-1"
            >
              <div className="flex items-center justify-between px-4 pt-3">
                <span className="mx-auto h-1.5 w-12 rounded-full bg-graphite/50" aria-hidden />
              </div>
              <div className="flex items-center justify-between px-4 py-2">
                <p className="font-condensed text-lg font-semibold uppercase">Filters</p>
                <button type="button" aria-label="Close filters" onClick={() => setSheet(false)} className="press flex size-11 items-center justify-center">
                  <X className="size-5" aria-hidden />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto overscroll-contain px-4 pb-4">{controls}</div>
              <div className="border-t border-rule p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
                <button
                  type="button"
                  onClick={() => setSheet(false)}
                  className="press h-12 w-full rounded-md bg-blueline font-medium text-[var(--on-blueline)]"
                >
                  {pending ? 'Updating...' : `Show ${total.toLocaleString()} results`}
                </button>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  )
}

function Select({
  label,
  value,
  onChange,
  options,
  placeholder = 'Any',
  hideLabel,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  options: Option[]
  placeholder?: string
  hideLabel?: boolean
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className={cn('font-condensed text-sm uppercase tracking-wide text-graphite', hideLabel && 'sr-only')}>{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-12 rounded-md border border-rule bg-ink-1 px-3 text-base text-paper focus:border-blueline focus:outline-none"
      >
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}
