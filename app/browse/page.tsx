import type { Metadata } from 'next'
import { BrowseClient } from '@/components/browse/browse-client'

export const metadata: Metadata = {
  title: 'Browse',
  description: 'Filter every anime by genre, year, season, format and status.',
}

export default function BrowsePage() {
  return <BrowseClient />
}
