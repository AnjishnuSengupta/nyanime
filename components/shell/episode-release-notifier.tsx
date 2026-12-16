'use client'

import { useEffect } from 'react'
import { fetchPool } from '@/lib/cloud-pool'
import { getUserSnapshot, userActions } from '@/lib/user-store'

const CHECK_INTERVAL_MS = 15 * 60 * 1000
const NOTIFIED_EPISODES_KEY = 'nyanime.notifiedEpisodes'

function loadNotifiedMap(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(NOTIFIED_EPISODES_KEY)
    const parsed = raw ? (JSON.parse(raw) as Record<string, number>) : {}
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function saveNotifiedMap(map: Record<string, number>): void {
  try {
    window.localStorage.setItem(NOTIFIED_EPISODES_KEY, JSON.stringify(map))
  } catch {
    // ignore storage limits
  }
}

async function showDesktopNotification(title: string, body: string, tag: string, url: string) {
  if (typeof window === 'undefined' || !('Notification' in window)) return
  if (Notification.permission !== 'granted') return

  const options: NotificationOptions = {
    body,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag,
    data: { url },
  }

  try {
    if ('serviceWorker' in navigator) {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((r) => setTimeout(() => r(null), 1500)),
      ])
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(title, options)
        return
      }
    }
  } catch {
    // fallback below
  }

  try {
    const n = new Notification(title, options)
    n.onclick = () => {
      window.focus()
      window.location.href = url
      n.close()
    }
  } catch {
    // ignore notification blocks
  }
}

export function EpisodeReleaseNotifier() {
  useEffect(() => {
    const controller = new AbortController()

    const checkReleases = async () => {
      const snapshot = getUserSnapshot()
      if (!snapshot.alertsEnabled) return
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return

      const muted = new Set(snapshot.mutedNotifications)
      const watching = Object.values(snapshot.library).filter(
        (item) => item.status === 'watching' && !muted.has(item.id)
      )
      if (watching.length === 0) return

      const ids = watching.map((w) => w.id).slice(0, 50)
      try {
        const res = await fetchPool(`/api/anime/next-episode-batch?ids=${ids.join(',')}`, {
          kind: 'next-only',
          signal: controller.signal,
        })
        if (!res.ok) return
        const entries = (await res.json()) as Array<{
          anilistId: number
          nextEpisode: number | null
          airingAt: number | null
        }>
        const nowSec = Math.floor(Date.now() / 1000)
        const notified = loadNotifiedMap()
        let dirty = false

        for (const entry of entries) {
          const saved = snapshot.library[entry.anilistId]
          if (!saved) continue
          const airedEp =
            entry.nextEpisode && entry.nextEpisode > 1
              ? entry.nextEpisode - 1
              : entry.airingAt && entry.airingAt <= nowSec
                ? entry.nextEpisode
                : null

          if (!airedEp) continue
          const prevNotified = notified[String(entry.anilistId)] ?? 0
          if (airedEp > prevNotified && !saved.watchedEpisodes.includes(airedEp)) {
            notified[String(entry.anilistId)] = airedEp
            dirty = true
            userActions.markNotificationSeen(`${entry.anilistId}:${airedEp}`)
            await showDesktopNotification(
              `${saved.title} · Episode ${airedEp}`,
              `Episode ${airedEp} is now available on the light table.`,
              `nyanime-ep-${entry.anilistId}-${airedEp}`,
              `/watch/${entry.anilistId}/${airedEp}`
            )
          }
        }
        if (dirty) saveNotifiedMap(notified)
      } catch {
        // ignore network/abort errors
      }
    }

    const initialTimer = window.setTimeout(() => void checkReleases(), 3000)
    const interval = window.setInterval(() => void checkReleases(), CHECK_INTERVAL_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void checkReleases()
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      controller.abort()
      window.clearTimeout(initialTimer)
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  return null
}
