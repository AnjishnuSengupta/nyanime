'use client'

import { useEffect, useState } from 'react'
import { RefreshCw, ShieldAlert, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import type { BlockedSourceKind } from '@/lib/streaming/shield'

const SESSION_DISMISS_KEY = 'nyanime:shield-notice-dismissed'

export function ShieldNoticeModal() {
  const [open, setOpen] = useState(false)
  const [blockedSource, setBlockedSource] = useState<BlockedSourceKind>('catalog')

  useEffect(() => {
    const onBlocked = (event: Event) => {
      try {
        if (sessionStorage.getItem(SESSION_DISMISS_KEY) === '1') return
      } catch {
        // Ignore storage errors
      }
      const customEvent = event as CustomEvent<{ source?: BlockedSourceKind }>
      setBlockedSource(customEvent.detail?.source ?? 'catalog')
      setOpen(true)
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && open) handleDismiss()
    }

    window.addEventListener('nyanime:content-blocked', onBlocked)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('nyanime:content-blocked', onBlocked)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const handleDismiss = () => {
    try {
      sessionStorage.setItem(SESSION_DISMISS_KEY, '1')
    } catch {
      // Ignore storage errors
    }
    setOpen(false)
  }

  const handleRetry = () => {
    try {
      sessionStorage.removeItem(SESSION_DISMISS_KEY)
    } catch {
      // Ignore
    }
    setOpen(false)
    window.dispatchEvent(new Event('nyanime:retry-catalog'))
  }

  const handleReload = () => {
    try {
      sessionStorage.removeItem(SESSION_DISMISS_KEY)
    } catch {
      // Ignore
    }
    window.location.reload()
  }

  const detailText =
    blockedSource === 'playback'
      ? 'Stream playlists or third-party playback embeds appear to be blocked by your browser shield or content blocker.'
      : blockedSource === 'media'
        ? 'Anime artwork and external media requests appear to be blocked by a browser shield or DNS filter.'
        : 'Third-party anime metadata requests are being blocked by an ad blocker or strict shield, causing content to stall.'

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="shield-notice-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[75] flex items-center justify-center bg-ink-0/75 p-4 backdrop-blur-sm"
          onClick={(e) => e.target === e.currentTarget && handleDismiss()}
        >
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            data-notice="content-access"
            className="w-full max-w-md rounded-xl border border-rule bg-ink-1 p-6 text-paper shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-blueline/40 bg-blueline/12 text-blueline">
                <ShieldAlert className="size-5" aria-hidden />
              </div>
              <button
                type="button"
                onClick={handleDismiss}
                aria-label="Close shield notice"
                className="flex size-11 items-center justify-center rounded-md border border-transparent text-graphite transition-colors hover:border-rule hover:text-paper"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>

            <h2 id="shield-notice-title" className="mt-4 font-display text-lg font-bold text-paper">
              Check your browser shield or blocker
            </h2>

            <div className="mt-2 space-y-2.5 text-sm leading-relaxed text-graphite">
              <p>{detailText}</p>
              <p className="text-paper/90">
                NyAnime serves zero ads and routes media safely through same-origin endpoints. Pause uBlock, Brave Shields, or AdGuard for this host if streams stall.
              </p>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={handleDismiss}
                className="press flex h-11 items-center rounded-md border border-rule px-4 text-sm font-medium text-graphite transition-colors hover:text-paper"
              >
                Continue anyway
              </button>
              <button
                type="button"
                onClick={handleReload}
                className="press flex h-11 items-center rounded-md border border-rule bg-ink-0/60 px-4 text-sm font-medium text-paper transition-colors hover:border-blueline"
              >
                Reload page
              </button>
              <button
                type="button"
                onClick={handleRetry}
                className="press flex h-11 items-center gap-2 rounded-md bg-blueline px-4 text-sm font-medium text-[var(--on-blueline)] transition-colors hover:bg-blueline/90"
              >
                <RefreshCw className="size-4" aria-hidden />
                Retry now
              </button>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}
