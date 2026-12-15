import type { Metadata } from 'next'
import { PartyRoom } from '@/components/party/party-room'

export const metadata: Metadata = {
  title: 'Screening Room',
  description: 'Watch anime in frame-synced Light Table Watch Together mode.',
}

export default async function PartyRoomPage({ params }: { params: Promise<{ roomId: string }> }) {
  const { roomId } = await params
  return <PartyRoom roomId={roomId} />
}
