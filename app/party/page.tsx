import type { Metadata } from 'next'
import { PartyLobby } from '@/components/party/party-lobby'

export const metadata: Metadata = {
  title: 'Watch Together — Anime Watch Party',
  description: 'Host or join synchronized anime screening rooms with live reactions, ready checks, and chat on NyAnime.',
  alternates: { canonical: '/party' },
  openGraph: {
    title: 'Watch Together — Anime Watch Party · NyAnime',
    description: 'Host or join synchronized anime screening rooms with live reactions, ready checks, and chat on NyAnime.',
    url: '/party',
  },
}

export default function PartyPage() {
  return <PartyLobby />
}
