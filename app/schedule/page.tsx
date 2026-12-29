import type { Metadata } from 'next'
import { ScheduleClient } from '@/components/schedule/schedule-client'

export const metadata: Metadata = {
  title: 'Anime Airing Schedule',
  description: 'Every anime episode airing this week, automatically converted to your local time zone.',
  alternates: { canonical: '/schedule' },
  openGraph: {
    title: 'Anime Airing Schedule · NyAnime',
    description: 'Every anime episode airing this week, automatically converted to your local time zone.',
    url: '/schedule',
  },
}

export default function SchedulePage() {
  return <ScheduleClient />
}
