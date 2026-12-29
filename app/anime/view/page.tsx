import type { Metadata } from 'next'
import { AnimeClient } from '@/components/detail/anime-client'

export const metadata: Metadata = {
  title: 'Anime details',
}

export default function AnimeViewPage() {
  return <AnimeClient />
}
