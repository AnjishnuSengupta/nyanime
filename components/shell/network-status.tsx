'use client'

import { useEffect, useRef, useState } from 'react'
import { RefreshCw, Wifi, WifiOff } from 'lucide-react'
import { cn } from '@/lib/utils'

export function NetworkStatus() {
  const [online, setOnline] = useState(true)
  const [visible, setVisible] = useState(false)
  const wasOfflineRef = useRef(false)
  const dismissRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setOnline(navigator.onLine)
    if (!navigator.onLine) {
      wasOfflineRef.current = true
      setVisible(true)
    }

    const onOffline = () => {
      setOnline(false)
      setVisible(true)
      wasOfflineRef.current = true
      if (dismissRef.current) clearTimeout(dismissRef.current)
    }

    const onOnline = () => {
      setOnline(true)
      if (wasOfflineRef.current) {
        wasOfflineRef.current = false
        setVisible(true)
        dismissRef.current = setTimeout(() => setVisible(false), 3000)
      }
    }

    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      if (dismissRef.current) clearTimeout(dismissRef.current)
    }
  }, [])

  if (!visible) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-16 z-[65] flex justify-center px-4"
    >
      <div
        className={cn(
          'acetate pointer-events-auto flex items-center gap-3 rounded-lg border px-4 py-2.5 text-sm shadow-lg',
          online ? 'border-blueline/60 text-paper' : 'border-destructive/70 text-paper'
        )}
      >
        {online ? (
          <Wifi className="size-4 shrink-0 text-blueline" aria-hidden />
        ) : (
          <WifiOff className="size-4 shrink-0 text-destructive" aria-hidden />
        )}
        <span>{online ? 'Connection restored.' : 'Offline: stream playback paused.'}</span>
        {!online ? (
          <button
            type="button"
            onClick={() => window.location.reload()}
            aria-label="Reload page"
            className="press flex size-8 items-center justify-center rounded border border-rule text-paper hover:border-blueline"
          >
            <RefreshCw className="size-3.5" aria-hidden />
          </button>
        ) : null}
      </div>
    </div>
  )
}
