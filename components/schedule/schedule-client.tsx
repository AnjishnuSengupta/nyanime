'use client'

import { useEffect, useState } from 'react'
import { getAiringClient } from '@/lib/anilist-client'
import type { AiringItem } from '@/lib/types'
import { WeekSheet } from '@/components/schedule/week-sheet'
import { PageTransition } from '@/components/shell/page-transition'

export function ScheduleClient({ initialItems = null }: { initialItems?: AiringItem[] | null }) {
  const [items, setItems] = useState<AiringItem[] | null>(initialItems)

  useEffect(() => {
    if (initialItems) return
    let active = true
    getAiringClient(7)
      .then((res) => {
        if (active) setItems(res)
      })
      .catch(() => {
        if (active) setItems([])
      })
    return () => {
      active = false
    }
  }, [initialItems])

  return (
    <PageTransition>
      <div className="mx-auto flex max-w-[1536px] flex-col gap-8 px-4 pt-24 md:px-8 lg:pt-28">
        <header className="flex flex-col gap-1">
          <p className="font-condensed text-sm uppercase tracking-wide text-graphite">Exposure sheet</p>
          <h1 className="font-expanded text-3xl font-extrabold text-balance md:text-5xl">This week on the table</h1>
          <p className="text-sm text-graphite">Times are shown in your local time zone.</p>
        </header>
        {items === null ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="skeleton h-40 rounded-lg" />
            ))}
          </div>
        ) : (
          <WeekSheet items={items} />
        )}
      </div>
    </PageTransition>
  )
}
