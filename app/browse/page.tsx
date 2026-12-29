import type { Metadata } from 'next'
import { BrowseClient } from '@/components/browse/browse-client'

export const metadata: Metadata = {
  title: 'Browse Anime',
  description: 'Filter and discover anime by genre, release year, season, format, status, and score on NyAnime.',
  alternates: { canonical: '/browse' },
  openGraph: {
    title: 'Browse Anime · NyAnime',
    description: 'Filter and discover anime by genre, release year, season, format, status, and score on NyAnime.',
    url: '/browse',
  },
}

export default function BrowsePage() {
  return <BrowseClient />
}
