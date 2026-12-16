'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useState } from 'react'
import { Bell, BellOff } from 'lucide-react'
import type { AiringItem } from '@/lib/types'
import { displayTitle, countdownParts } from '@/lib/format'
import { useNow } from '@/hooks/use-client-env'
import { useUserState, userActions } from '@/lib/user-store'
import { cn } from '@/lib/utils'

export type DayColumn = { key: string; label: string; date: number; isToday: boolean; items: AiringItem[]; more: number }

export function groupByLocalDay(items: AiringItem[], now: number, days = 7, perDay = Infinity): DayColumn[] {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  return Array.from({ length: days }, (_, i) => {
    const dayStart = new Date(start)
    dayStart.setDate(start.getDate() + i)
    const dayEnd = new Date(dayStart)
    dayEnd.setDate(dayStart.getDate() + 1)
    const inDay = items.filter((a) => a.airingAt * 1000 >= dayStart.getTime() && a.airingAt * 1000 < dayEnd.getTime())
    const picked =
      perDay === Infinity
        ? inDay
        : [...inDay].sort((a, b) => b.media.popularity - a.media.popularity).slice(0, perDay)
    return {
      key: dayStart.toISOString(),
      label: dayStart.toLocaleDateString(undefined, { weekday: 'short' }),
      date: dayStart.getDate(),
      isToday: i === 0,
      items: picked.sort((a, b) => a.airingAt - b.airingAt),
      more: inDay.length - picked.length,
    }
  })
}

export function AiringChip({
  a,
  now,
  compact = false,
  showBell = false,
}: {
  a: AiringItem
  now: number
  compact?: boolean
  showBell?: boolean
}) {
  const [hovered, setHovered] = useState(false)
  const state = useUserState()
  const muted = state.mutedNotifications.includes(a.media.id)
  const secs = a.airingAt - now / 1000
  const aired = secs <= 0
  const title = displayTitle(a.media.title)
  const time = new Date(a.airingAt * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={cn(
        'group flex items-center gap-1 rounded-md transition-colors hover:bg-ink-0/60',
        aired && 'opacity-60 hover:opacity-100',
      )}
    >
      <Link href={`/anime/${a.media.id}`} prefetch={false} className="press flex min-w-0 flex-1 items-center gap-3 p-2">
        <span
          className="relative aspect-[2/3] w-10 shrink-0 overflow-hidden rounded-sm bg-ink-0"
          style={{ boxShadow: `inset 0 0 0 1px ${a.media.coverImage.color ?? '#8a94a3'}55` }}
        >
          {a.media.coverImage.large ? (
            <Image src={a.media.coverImage.large} alt="" fill sizes="40px" className="object-cover" />
          ) : null}
        </span>
        <span className="flex min-w-0 flex-col">
          <span className={cn('text-sm font-medium leading-snug text-paper', compact ? 'line-clamp-1' : 'line-clamp-2')}>
            {title}
          </span>
          <span className="text-sm text-graphite tabular">
            {`EP ${a.episode} · ${time}`}
            {!aired && (secs < 86400 || hovered) ? (
              <span className="text-blueline">{` · in ${countdownParts(secs)}`}</span>
            ) : null}
          </span>
        </span>
      </Link>
      {showBell ? (
        <button
          type="button"
          onClick={() => userActions.toggleMuteNotification(a.media.id)}
          aria-label={muted ? `Unmute ${title} alerts` : `Mute ${title} alerts`}
          aria-pressed={!muted}
          className="press mr-1 flex size-10 shrink-0 items-center justify-center rounded-md text-graphite hover:text-paper"
        >
          {muted ? <BellOff className="size-4" aria-hidden /> : <Bell className="size-4 text-blueline" aria-hidden />}
        </button>
      ) : null}
    </div>
  )
}

export function NowLine({ now }: { now: number }) {
  return (
    <div className="flex items-center gap-2 py-1" aria-label="Now">
      <span className="size-2 rounded-full bg-blueline" />
      <span className="h-px flex-1 bg-blueline" />
      <span className="font-condensed text-sm text-blueline tabular">
        {new Date(now).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
      </span>
    </div>
  )
}

export function AiringSheet({ items }: { items: AiringItem[] }) {
  const now = useNow()

  if (!now) {
    return (
      <div className="rail gap-3 lg:grid lg:grid-cols-7 lg:overflow-visible" aria-hidden>
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="skeleton h-80 w-[78vw] shrink-0 rounded-lg sm:w-72 lg:w-auto" />
        ))}
      </div>
    )
  }

  const days = groupByLocalDay(items, now, 7, 6)

  return (
    <div className="rail -mx-4 gap-3 px-4 lg:mx-0 lg:grid lg:grid-cols-7 lg:gap-0 lg:overflow-visible lg:px-0 lg:[&>*]:snap-none">
      {days.map((day) => {
        const nowIndex = day.isToday ? day.items.findIndex((a) => a.airingAt * 1000 > now) : -1
        return (
          <section
            key={day.key}
            aria-label={day.isToday ? 'Today' : day.label}
            className={cn(
              'flex w-[78vw] shrink-0 flex-col rounded-lg border border-rule bg-ink-1 sm:w-72 lg:w-auto lg:rounded-none lg:border-y-0 lg:border-l-0 lg:bg-transparent lg:last:border-r-0',
              day.isToday && 'lg:bg-ink-1',
            )}
          >
            <header className="flex items-baseline justify-between border-b border-rule px-3 py-3">
              <span className={cn('font-condensed text-base font-semibold uppercase', day.isToday ? 'text-blueline' : 'text-paper')}>
                {day.isToday ? 'Today' : day.label}
              </span>
              <span className="font-condensed text-sm text-graphite tabular">{day.date}</span>
            </header>
            <div className="flex flex-col gap-0.5 p-1.5">
              {day.items.length === 0 ? <p className="p-3 text-sm text-graphite">Nothing airing.</p> : null}
              {day.items.map((a, i) => (
                <div key={a.id}>
                  {i === nowIndex ? <NowLine now={now} /> : null}
                  <AiringChip a={a} now={now} />
                </div>
              ))}
              {day.isToday && nowIndex === -1 && day.items.length > 0 ? <NowLine now={now} /> : null}
              {day.more > 0 ? (
                <Link href="/schedule" className="px-3 py-2 text-sm text-graphite hover:text-paper">
                  {`+${day.more} more`}
                </Link>
              ) : null}
            </div>
          </section>
        )
      })}
    </div>
  )
}
