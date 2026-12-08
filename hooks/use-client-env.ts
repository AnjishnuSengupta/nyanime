'use client'

import { useSyncExternalStore } from 'react'

const nowListeners = new Set<() => void>()
let nowTimer: ReturnType<typeof setInterval> | undefined
let nowValue = 0

function subscribeNow(cb: () => void) {
  nowListeners.add(cb)
  if (!nowTimer) {
    nowValue = Date.now()
    nowTimer = setInterval(() => {
      nowValue = Date.now()
      nowListeners.forEach((l) => l())
    }, 15_000)
  }
  return () => {
    nowListeners.delete(cb)
    if (!nowListeners.size && nowTimer) {
      clearInterval(nowTimer)
      nowTimer = undefined
    }
  }
}

/** Current time in ms, ticking every 15s. Returns 0 during SSR and hydration. */
export function useNow() {
  return useSyncExternalStore(
    subscribeNow,
    () => nowValue || (nowValue = Date.now()),
    () => 0,
  )
}

export function useMediaQuery(query: string) {
  return useSyncExternalStore(
    (cb) => {
      const mql = window.matchMedia(query)
      mql.addEventListener('change', cb)
      return () => mql.removeEventListener('change', cb)
    },
    () => window.matchMedia(query).matches,
    () => false,
  )
}

export function isLowEndDevice() {
  if (typeof navigator === 'undefined') return true
  const nav = navigator as Navigator & { deviceMemory?: number }
  return (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 4
}
