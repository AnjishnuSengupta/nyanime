import type { Metadata } from 'next'
import { AnimeClient } from '@/components/detail/anime-client'

export const metadata: Metadata = {
  title: 'Anime details',
}

export default async function AnimePage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id)
  return <AnimeClient initialId={Number.isInteger(id) && id > 0 ? id : 0} />
}
