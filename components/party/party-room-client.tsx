'use client'

import { useEffect, useState } from 'react'
import { PartyRoom } from './party-room'

export function PartyRoomClient({ initialRoomId }: { initialRoomId?: string }) {
  const [roomId, setRoomId] = useState(initialRoomId ?? '')

  useEffect(() => {
    if (initialRoomId) {
      setRoomId(initialRoomId)
      return
    }
    const m = window.location.pathname.match(/^\/party\/([^/?#]+)/)
    if (m?.[1]) setRoomId(decodeURIComponent(m[1]))
  }, [initialRoomId])

  if (!roomId) {
    return (
      <div className="mx-auto flex min-h-[60dvh] max-w-[1536px] items-center justify-center px-4 pt-24">
        <div className="skeleton h-72 w-full max-w-3xl rounded-xl" />
      </div>
    )
  }

  return <PartyRoom roomId={roomId} />
}
