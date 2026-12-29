import type { Metadata } from 'next'
import { WatchClient } from '@/components/watch/watch-client'

export const metadata: Metadata = {
  title: 'Watch',
}

export default function WatchEpisodeShellPage() {
  return <WatchClient />
}
