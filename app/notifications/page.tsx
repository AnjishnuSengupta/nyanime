'use client'

import Image from 'next/image'
import Link from 'next/link'
import { Bell, BellOff, Check } from 'lucide-react'
import { PageTransition } from '@/components/shell/page-transition'
import { PegHoles } from '@/components/cel/motifs'
import { useNow } from '@/hooks/use-client-env'
import { countdownParts } from '@/lib/format'
import { useUserState, userActions } from '@/lib/user-store'
import { cn } from '@/lib/utils'

const WEEK_SEC = 7 * 86400

export default function NotificationsPage() {
  const state = useUserState()
  const now = useNow()

  const watching = Object.values(state.library)
    .filter((item) => item.status === 'watching' && item.nextAiringEpisode)
    .sort((a, b) => a.nextAiringEpisode!.airingAt - b.nextAiringEpisode!.airingAt)

  const toggleAlerts = async () => {
    if (!state.alertsEnabled && 'Notification' in window && Notification.permission === 'default') {
      await Notification.requestPermission().catch(() => {})
    }
    userActions.setAlertsEnabled(!state.alertsEnabled)
  }

  return (
    <PageTransition>
      <div className="mx-auto flex max-w-4xl flex-col gap-8 px-4 pt-24 md:px-8 lg:pt-28">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <p className="font-condensed text-sm uppercase tracking-wide text-graphite">Notifications</p>
            <h1 className="font-expanded text-3xl font-extrabold text-balance md:text-5xl">Up next on air</h1>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={state.alertsEnabled}
            onClick={toggleAlerts}
            className="press flex h-11 items-center gap-3 rounded-md border border-rule bg-ink-1 px-4 text-sm text-paper"
          >
            <span>Episode alerts</span>
            <span className="relative inline-block h-6 w-10 shrink-0 rounded-full bg-ink-0 shadow-[inset_0_0_0_1px_var(--rule)]">
              <span
                className={cn(
                  'absolute left-0 top-1 block size-4 rounded-full bg-blueline transition-transform duration-[220ms] ease-[var(--ease-out)]',
                  state.alertsEnabled ? 'translate-x-5' : 'translate-x-1',
                )}
              />
            </span>
          </button>
        </header>

        {watching.length === 0 ? (
          <div className="flex flex-col items-center gap-5 py-16 text-center">
            <div className="relative flex aspect-[4/3] w-64 items-center justify-center rounded-lg border border-rule bg-ink-1">
              <PegHoles className="absolute left-1/2 top-3 -translate-x-1/2" />
              <span className="font-condensed text-sm uppercase tracking-wide text-graphite">No airing alerts</span>
            </div>
            <p className="max-w-sm text-base text-graphite">
              Add currently airing shows to Watching in your library to track episode countdowns here.
            </p>
            <Link href="/schedule" className="press flex h-11 items-center rounded-md bg-blueline px-5 font-medium text-[var(--on-blueline)]">
              Open schedule
            </Link>
          </div>
        ) : (
          <ul className="flex flex-col divide-y divide-rule rounded-lg border border-rule bg-ink-1">
            {watching.map((item) => {
              const ep = item.nextAiringEpisode!
              const secs = now ? Math.max(0, ep.airingAt - now / 1000) : 0
              const progress = now ? Math.min(1, Math.max(0.05, 1 - secs / WEEK_SEC)) : 0.2
              const notifKey = `${item.id}:${ep.episode}`
              const seen = state.seenNotifications.includes(notifKey)
              const muted = state.mutedNotifications.includes(item.id)
              const withinHour = now > 0 && secs > 0 && secs <= 3600

              return (
                <li
                  key={item.id}
                  className={cn('flex flex-wrap items-center gap-4 p-4', (seen || muted) && 'opacity-65')}
                >
                  <Link href={`/anime/${item.id}`} prefetch={false} className="relative aspect-[2/3] w-14 shrink-0 overflow-hidden rounded bg-ink-0">
                    {item.cover ? <Image src={item.cover} alt={item.title} fill sizes="56px" className="object-cover" /> : null}
                  </Link>

                  <div className="min-w-0 flex-1">
                    <Link href={`/anime/${item.id}`} prefetch={false} className="line-clamp-1 font-medium text-paper hover:text-blueline">
                      {item.title}
                    </Link>
                    <p className="text-sm text-graphite tabular">
                      {`EP ${ep.episode} · `}
                      <span className={cn(withinHour ? 'text-blueline font-medium' : 'text-paper')}>
                        {secs > 0 ? `in ${countdownParts(secs)}` : 'Aired'}
                      </span>
                    </p>
                  </div>

                  {/* Progress ring for time until airing */}
                  <div className="flex items-center gap-3">
                    <svg className="size-10 -rotate-90" viewBox="0 0 36 36" aria-hidden>
                      <circle cx="18" cy="18" r="15" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-rule" />
                      <circle
                        cx="18"
                        cy="18"
                        r="15"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeDasharray="94.2"
                        strokeDashoffset={94.2 * (1 - progress)}
                        className="text-blueline"
                      />
                    </svg>

                    <button
                      type="button"
                      onClick={() => userActions.markNotificationSeen(notifKey)}
                      disabled={seen}
                      aria-label={`Mark ${item.title} episode ${ep.episode} seen`}
                      className={cn(
                        'press flex h-10 items-center gap-1.5 rounded-md border px-3 text-sm',
                        seen ? 'border-blueline/40 text-blueline' : 'border-rule text-paper hover:border-blueline',
                      )}
                    >
                      <Check className="size-4" aria-hidden />
                      {seen ? 'Seen' : 'Mark seen'}
                    </button>

                    <button
                      type="button"
                      onClick={() => userActions.toggleMuteNotification(item.id)}
                      aria-label={muted ? `Unmute ${item.title}` : `Mute ${item.title}`}
                      className="press flex size-10 items-center justify-center rounded-md border border-rule text-graphite hover:text-paper"
                    >
                      {muted ? <BellOff className="size-4" aria-hidden /> : <Bell className="size-4 text-blueline" aria-hidden />}
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </PageTransition>
  )
}
