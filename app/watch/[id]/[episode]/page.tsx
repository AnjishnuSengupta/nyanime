import type { Metadata } from 'next'
import { WatchClient } from '@/components/watch/watch-client'

export const metadata: Metadata = {
  title: 'Watch',
}

export default async function WatchPage({ params }: { params: Promise<{ id: string; episode: string }> }) {
  const { id, episode } = await params
  const animeId = Number(id)
  const ep = Number(episode)
  return (
    <WatchClient
      initialId={Number.isInteger(animeId) && animeId > 0 ? animeId : 0}
      initialEpisode={Number.isInteger(ep) && ep > 0 ? ep : 1}
    />
  )
}
