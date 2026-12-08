import type { Metadata } from 'next'
import { getAiring } from '@/lib/anilist'
import { WeekSheet } from '@/components/schedule/week-sheet'
import { PageTransition } from '@/components/shell/page-transition'

export const metadata: Metadata = {
  title: 'Schedule',
  description: 'Every episode airing this week, in your local time.',
}

export const revalidate = 1800

export default async function SchedulePage() {
  const airing = await getAiring(7)
  return (
    <PageTransition>
      <div className="mx-auto flex max-w-[1536px] flex-col gap-8 px-4 pt-24 md:px-8 lg:pt-28">
        <header className="flex flex-col gap-1">
          <p className="font-condensed text-sm uppercase tracking-wide text-graphite">Exposure sheet</p>
          <h1 className="font-expanded text-3xl font-extrabold text-balance md:text-5xl">This week on the table</h1>
          <p className="text-sm text-graphite">Times are shown in your local time zone.</p>
        </header>
        <WeekSheet items={airing} />
      </div>
    </PageTransition>
  )
}
