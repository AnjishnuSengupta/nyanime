import type { Metadata } from 'next'
import { PartyLobby } from '@/components/party/party-lobby'

export const metadata: Metadata = {
  title: 'Watch Together',
  description: 'Host or join synchronized anime screening rooms with Exposure Notes, Animator Ready Checks, and live polls.',
}

export default function PartyPage() {
  return <PartyLobby />
}
