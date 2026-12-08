'use client'

import Link from 'next/link'
import { useState } from 'react'
import { motion } from 'motion/react'
import type { AiringItem } from '@/lib/types'
import { useNow } from '@/hooks/use-client-env'
import { useUserState } from '@/lib/user-store'
import { AiringChip, groupByLocalDay, NowLine } from '@/components/home/airing-sheet'
import { cn } from '@/lib/utils'

export function WeekSheet({ items }: { items: AiringItem[] }) {
  const now = useNow()
  const state = useUserState()
  const [day, setDay] = useState(0)
  const [onlyMine, setOnlyMine] = useState(false)

  if (!now) {
    return (
      <div className="flex flex-col gap-3" aria-hidden>
        <div className="skeleton h-14 rounded-lg" />
        <div className="skeleton h-[60vh] rounded-lg" />
      </div>
    )
  }

  const filtered = onlyMine ? items.filter((a) => Boolean(state.library[a.media.id])) : items
  const days = groupByLocalDay(filtered, now, 7)
  const nowIndexFor = (i: number) => (days[i].isToday ? days[i].items.findIndex((a) => a.airingAt * 1000 > now) : -1)

  const column = (i: number, compact: boolean) => {
    const d = days[i]
    const nowIndex = nowIndexFor(i)
    return (
      <div className="flex flex-col gap-0.5 p-1.5">
        {d.items.length === 0 ? (
          <p className="p-3 text-sm text-graphite">
            {onlyMine ? 'None of your saved shows air this day.' : 'Nothing airing.'}
          </p>
        ) : null}
        {d.items.map((a, j) => (
          <div key={a.id}>
            {j === nowIndex ? <NowLine now={now} /> : null}
            <AiringChip a={a} now={now} compact={compact} showBell />
          </div>
        ))}
        {d.isToday && nowIndex === -1 && d.items.length > 0 ? <NowLine now={now} /> : null}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          role="switch"
          aria-checked={onlyMine}
          onClick={() => setOnlyMine((v) => !v)}
          className="press flex h-11 items-center gap-3 rounded-md border border-rule bg-ink-1 px-4 text-sm text-paper"
        >
          <span>Only my shows</span>
          <span className="relative inline-block h-6 w-10 shrink-0 rounded-full bg-ink-0 shadow-[inset_0_0_0_1px_var(--rule)]">
            <span
              className={cn(
                'absolute left-0 top-1 block size-4 rounded-full bg-blueline transition-transform duration-[220ms] ease-[var(--ease-out)]',
                onlyMine ? 'translate-x-5' : 'translate-x-1',
              )}
            />
          </span>
        </button>

        <Link href="/notifications" className="text-sm text-graphite hover:text-blueline">
          Manage episode alerts
        </Link>
      </div>

      {/* Mobile: day picker + vertical timeline */}
      <div className="flex flex-col gap-4 lg:hidden">
        <div role="tablist" aria-label="Day" className="rail -mx-4 gap-2 px-4">
          {days.map((d, i) => (
            <button
              key={d.key}
              type="button"
              role="tab"
              aria-selected={day === i}
              onClick={() => setDay(i)}
              className={cn(
                'press relative flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-lg border',
                day === i ? 'border-blueline text-paper' : 'border-rule text-graphite',
              )}
            >
              {day === i ? (
                <motion.span
                  layoutId="day-pick"
                  className="absolute inset-0 rounded-lg bg-blueline/15"
                  transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                />
              ) : null}
              <span className="relative font-condensed text-sm uppercase">{d.isToday ? 'Today' : d.label}</span>
              <span className="relative font-display text-lg font-bold tabular">{d.date}</span>
            </button>
          ))}
        </div>
        <div role="tabpanel" className="rounded-lg border border-rule bg-ink-1">
          {column(day, false)}
        </div>
      </div>

      {/* Desktop: 7-column exposure sheet */}
      <div className="hidden grid-cols-7 overflow-clip rounded-lg border border-rule lg:grid">
        {days.map((d, i) => (
          <section
            key={d.key}
            aria-label={d.isToday ? 'Today' : d.label}
            className={cn('flex min-w-0 flex-col border-r border-rule last:border-r-0', d.isToday && 'bg-ink-1')}
          >
            <header className="sticky top-[calc(4rem+env(safe-area-inset-top))] z-10 flex items-baseline justify-between border-b border-rule bg-ink-0 px-3 py-3">
              <span className={cn('font-condensed text-base font-semibold uppercase', d.isToday ? 'text-blueline' : 'text-paper')}>
                {d.isToday ? 'Today' : d.label}
              </span>
              <span className="font-condensed text-sm text-graphite tabular">{`${d.date} · ${d.items.length}`}</span>
            </header>
            {column(i, true)}
          </section>
        ))}
      </div>
    </div>
  )
}
