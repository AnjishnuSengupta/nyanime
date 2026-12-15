'use client'

import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Sparkles } from 'lucide-react'
import type { ExposureMark } from '@/lib/party/protocol'
import { getAvatar } from '@/lib/avatars'

interface ActiveBubble {
  mark: ExposureMark
  lane: number
  key: string
}

const TAG_ACCENT: Record<ExposureMark['tag'], string> = {
  peak: 'border-blueline/70 text-blueline',
  hype: 'border-amber-400/60 text-amber-300',
  twist: 'border-rose-400/60 text-rose-300',
  cry: 'border-cyan-400/60 text-cyan-300',
  note: 'border-rule text-paper/80',
}

export function ExposureNotesOverlay({
  marks,
  currentTime,
  enabled,
}: {
  marks: ExposureMark[]
  currentTime: number
  enabled: boolean
}) {
  const reducedMotion = useReducedMotion()
  const [bubbles, setBubbles] = useState<ActiveBubble[]>([])
  const shownIdsRef = useRef<Set<string>>(new Set())
  const lastTimeRef = useRef<number>(0)
  const laneCounterRef = useRef(0)

  // Clear replay tracker if user seeks backwards significantly
  useEffect(() => {
    if (currentTime + 2 < lastTimeRef.current) {
      shownIdsRef.current.clear()
    }
    lastTimeRef.current = currentTime
  }, [currentTime])

  useEffect(() => {
    if (!enabled || marks.length === 0) {
      setBubbles([])
      return
    }

    const due = marks.filter(
      (m) =>
        !shownIdsRef.current.has(m.id) &&
        currentTime >= m.videoTimeSec &&
        currentTime <= m.videoTimeSec + 1.1
    )
    if (due.length === 0) return

    const spawned: ActiveBubble[] = due.slice(0, 3).map((mark) => {
      shownIdsRef.current.add(mark.id)
      const lane = laneCounterRef.current % 3
      laneCounterRef.current += 1
      return { mark, lane, key: `${mark.id}-${Date.now()}` }
    })

    setBubbles((prev) => [...prev.slice(-6), ...spawned])

    const timer = setTimeout(() => {
      const dropKeys = new Set(spawned.map((b) => b.key))
      setBubbles((prev) => prev.filter((b) => !dropKeys.has(b.key)))
    }, 4400)

    return () => clearTimeout(timer)
  }, [currentTime, enabled, marks])

  if (!enabled || bubbles.length === 0) return null

  return (
    <div
      aria-live="off"
      className="pointer-events-none absolute inset-x-0 top-12 z-20 overflow-hidden px-4"
      style={{ height: '140px' }}
    >
      <AnimatePresence>
        {bubbles.map(({ mark, lane, key }) => {
          const av = getAvatar(mark.avatarId)
          const topPx = lane * 42
          return (
            <motion.div
              key={key}
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, x: '90%' }}
              animate={reducedMotion ? { opacity: 1 } : { opacity: 1, x: '0%' }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, x: '-25%' }}
              transition={{ duration: reducedMotion ? 0.25 : 4.1, ease: 'linear' }}
              style={{ top: `${topPx}px` }}
              className="absolute right-4 flex max-w-xs items-center gap-2 rounded-full border border-[#ECE8DF]/15 bg-[#0D1014]/80 px-2.5 py-1 text-xs text-[#ECE8DF] shadow-md backdrop-blur-md sm:max-w-sm"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={av.url} alt="" className="size-5 shrink-0 rounded-full object-cover" />
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 font-condensed text-[11px] uppercase tracking-wider ${TAG_ACCENT[mark.tag]}`}
              >
                <Sparkles className="size-2.5" aria-hidden />
                {mark.tag}
              </span>
              <span className="truncate font-medium">{mark.text}</span>
            </motion.div>
          )
        })}
      </AnimatePresence>
    </div>
  )
}
