'use client'

import { useNow } from '@/hooks/use-client-env'
import { countdownParts } from '@/lib/format'

export function Countdown({ airingAt, prefix = '', aired = 'Out now' }: { airingAt: number; prefix?: string; aired?: string }) {
  const now = useNow()
  if (!now) return <span className="tabular opacity-0">00h 00m</span>
  const secs = airingAt - now / 1000
  if (secs <= 0) return <span>{aired}</span>
  return (
    <span className="tabular">
      {prefix}
      {countdownParts(secs)}
    </span>
  )
}

export function LocalTime({ ts, options }: { ts: number; options?: Intl.DateTimeFormatOptions }) {
  const now = useNow()
  if (!now) return <span className="tabular opacity-0">00:00</span>
  return (
    <span className="tabular">
      {new Date(ts * 1000).toLocaleString(undefined, options ?? { hour: '2-digit', minute: '2-digit' })}
    </span>
  )
}
