import type { Metadata } from 'next'
import { ScheduleClient } from '@/components/schedule/schedule-client'

export const metadata: Metadata = {
  title: 'Schedule',
  description: 'Every episode airing this week, in your local time.',
}

export default function SchedulePage() {
  return <ScheduleClient />
}
