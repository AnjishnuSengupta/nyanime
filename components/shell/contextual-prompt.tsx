'use client'

import { usePathname } from 'next/navigation'
import { useSyncExternalStore } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Bell, Download, X } from 'lucide-react'
import { useUserState, userActions } from '@/lib/user-store'
import { getInstallPrompt, subscribeInstallPrompt, triggerPwaInstall } from './theme-sync'

export function ContextualPrompt() {
  const pathname = usePathname()
  const state = useUserState()
  const hasInstall = useSyncExternalStore(
    subscribeInstallPrompt,
    () => Boolean(getInstallPrompt()),
    () => false,
  )

  if (pathname.startsWith('/watch') || pathname.startsWith('/signin') || pathname.startsWith('/signup')) {
    return null
  }

  // Never show more than one prompt at a time.
  const showAlerts = state.episodeCompletedCount >= 1 && !state.alertsEnabled && !state.alertPromptDismissed
  const showPwa = !showAlerts && state.visitCount >= 2 && hasInstall && !state.pwaPromptDismissed

  if (!showAlerts && !showPwa) return null

  const enableAlerts = async () => {
    if ('Notification' in window && Notification.permission === 'default') {
      await Notification.requestPermission().catch(() => {})
    }
    userActions.setAlertsEnabled(true)
  }

  return (
    <AnimatePresence>
      <motion.aside
        key={showAlerts ? 'alerts' : 'pwa'}
        aria-live="polite"
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 12 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        className="acetate fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-4 right-4 z-40 mx-auto flex max-w-md items-center gap-3 rounded-lg border border-rule p-3 lg:bottom-6 lg:left-auto lg:right-6"
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-blueline/15 text-blueline">
          {showAlerts ? <Bell className="size-5" aria-hidden /> : <Download className="size-5" aria-hidden />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-paper">
            {showAlerts ? 'Get alerts when new episodes air' : 'Install NyAnime on this device'}
          </p>
        </div>
        {showAlerts ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={enableAlerts}
              className="press h-9 rounded-md bg-blueline px-3 text-sm font-medium text-[var(--on-blueline)]"
            >
              Enable
            </button>
            <button
              type="button"
              onClick={() => userActions.dismissAlertPrompt()}
              className="press h-9 rounded-md px-2.5 text-sm text-graphite hover:text-paper"
            >
              Not now
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => triggerPwaInstall()}
              className="press h-9 rounded-md bg-blueline px-3 text-sm font-medium text-[var(--on-blueline)]"
            >
              Install
            </button>
            <button
              type="button"
              onClick={() => userActions.dismissPwaPrompt()}
              aria-label="Dismiss install prompt"
              className="press flex size-9 items-center justify-center rounded-md text-graphite hover:text-paper"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
        )}
      </motion.aside>
    </AnimatePresence>
  )
}
